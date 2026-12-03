"use strict";

const byId = (id) => document.getElementById(id);
const storageKey = "kotoba.words.v3";
const previousStorageKey = "kotoba.words.v2";
const legacyStorageKey = "kotoba.words.v1";
const list = byId("list");
const search = byId("search");
const editor = byId("editor");
const form = byId("word-form");
const fields = ["term", "reading", "meaning"];
const optionalFields = ["example", "translation", "pos", "level"];
const levels = { N5: "N5", N4: "N4", N3: "N3", N2: "N2", N1: "N1", unclassified: "미분류" };
const parts = { noun: "명사", verb: "동사", adjective: "형용사", adverb: "부사", other: "기타" };
const instructions = {
  "ja-ko": "일본어를 보고 한국어 뜻을 떠올려 보세요.",
  "ko-ja": "한국어 뜻을 보고 일본어 단어를 떠올려 보세요.",
  listen: "스피커를 눌러 발음을 듣고 한국어 뜻을 떠올려 보세요.",
};
const sampleWords = [
  { id: "sample-1", term: "桜", reading: "さくら", meaning: "벚꽃", learned: false },
  { id: "sample-2", term: "図書館", reading: "としょかん", meaning: "도서관", learned: false },
  { id: "sample-3", term: "朝ご飯", reading: "あさごはん", meaning: "아침밥", learned: false },
];
let words = loadWords();
let editingId = null;
let questionId = null;
let reviewOnly = false;
let quizQuestions = [];
let quizAnswered = 0;
let quizCorrect = 0;
let quizLimit = 0;
let page = 0;
const pageSize = 20;
const levelFilter = byId("level-filter");
const posFilter = byId("pos-filter");
const studyFilter = byId("study-filter");
const quizMode = byId("quiz-mode");
const quizScope = byId("quiz-scope");
const quizCount = byId("quiz-count");
let activeSpeech = null;
let queuedSpeech = null;
let feedbackAudio = null;
const synthesis = window.speechSynthesis;
const isAppleMobile = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const wordSpeed = byId("word-speed");
const quizSpeed = byId("quiz-speed");
const quizSpeechStatus = byId("quiz-speech-status");

function speakText(text, status) {
  stopSpeech();
  status.textContent = "";
  if (!synthesis || typeof window.SpeechSynthesisUtterance !== "function") {
    status.textContent = "이 브라우저에서는 발음 재생을 지원하지 않아요.";
    return;
  }

  // 음성 목록은 브라우저 시작 직후 늦게 준비될 수 있어 누를 때마다 확인합니다.
  const japaneseVoices = synthesis.getVoices().filter((voice) =>
    /^ja(?:-|$)/i.test(voice.lang) && (navigator.onLine || voice.localService));
  const voice = japaneseVoices.find((entry) => entry.localService && entry.lang.toLowerCase() === "ja-jp") ??
    japaneseVoices.find((entry) => entry.localService) ??
    japaneseVoices.find((entry) => entry.lang.toLowerCase() === "ja-jp") ?? japaneseVoices[0];
  if (!voice) {
    status.textContent = navigator.onLine
      ? "사용할 수 있는 일본어 음성이 없어요. 기기의 일본어 음성 설정을 확인하거나 잠시 후 다시 눌러 주세요."
      : "오프라인에서 발음을 들으려면 기기에 일본어 음성이 설치되어 있어야 해요.";
    return;
  }

  const utterance = new window.SpeechSynthesisUtterance(text);
  utterance.voice = voice;
  utterance.lang = voice.lang;
  utterance.rate = Number(wordSpeed.value);
  utterance.onend = () => {
    if (activeSpeech === utterance) activeSpeech = null;
  };
  utterance.onerror = () => {
    if (activeSpeech !== utterance) return;
    activeSpeech = null;
    status.textContent = "일본어 발음을 재생하지 못했어요. 스피커 버튼을 다시 누르거나 기기의 음성 설정을 확인해 주세요.";
  };
  activeSpeech = utterance;
  synthesis.speak(utterance);
}

function stopSpeech() {
  if (queuedSpeech !== null) {
    clearTimeout(queuedSpeech);
    queuedSpeech = null;
  }
  if (!activeSpeech) return;
  activeSpeech = null;
  synthesis.cancel();
}

function pronounceQuizWord(word, delay = 0) {
  const text = word.reading.trim() || word.term;
  // 아이폰·아이패드에서는 채점 버튼을 누른 이벤트 안에서 발음을 시작합니다.
  if (!delay || isAppleMobile) {
    speakText(text, quizSpeechStatus);
    return;
  }
  queuedSpeech = setTimeout(() => {
    queuedSpeech = null;
    speakText(text, quizSpeechStatus);
  }, delay);
}

function playFeedback(correct) {
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!AudioContext) return 0;
  try {
    feedbackAudio ??= new AudioContext();
    if (feedbackAudio.state !== "running") {
      feedbackAudio.resume().catch(() => {});
    }
    const start = feedbackAudio.currentTime;
    const tone = feedbackAudio.createOscillator();
    const volume = feedbackAudio.createGain();
    tone.frequency.setValueAtTime(correct ? 523.25 : 349.23, start);
    tone.frequency.setValueAtTime(correct ? 659.25 : 261.63, start + 0.075);
    volume.gain.setValueAtTime(0, start);
    volume.gain.linearRampToValueAtTime(0.12, start + 0.015);
    volume.gain.linearRampToValueAtTime(0, start + 0.16);
    tone.connect(volume);
    volume.connect(feedbackAudio.destination);
    tone.start(start);
    tone.stop(start + 0.16);
    return 180;
  } catch {
    return 0;
  }
}

function warnStorage(message) {
  const warning = byId("storage-warning");
  warning.textContent = message;
  warning.hidden = false;
}

function loadWords() {
  try {
    const saved = localStorage.getItem(storageKey);
    const previous = saved === null ? localStorage.getItem(previousStorageKey) : null;
    const legacy = saved === null && previous === null ? localStorage.getItem(legacyStorageKey) : null;
    const stored = saved ?? previous ?? legacy;
    const parsed = stored === null ? sampleWords : JSON.parse(stored);
    if (!Array.isArray(parsed) || !parsed.every((word) =>
      word && ["id", ...fields].every((key) => typeof word[key] === "string"))) {
      throw new Error("저장 데이터 형식 오류");
    }
    if (saved !== null) return parsed;
    const expansion = previous === null ? jlptWords : jlptExpansion;
    const knownWords = new Set(parsed.map(wordKey));
    const knownIds = new Set(parsed.map((word) => word.id));
    return [...parsed, ...expansion.filter((word) => !knownIds.has(word.id) && !knownWords.has(wordKey(word)))];
  } catch {
    warnStorage("저장된 단어장을 불러오지 못했어요. 변경 전 브라우저의 저장 설정을 확인해 주세요.");
    return [...sampleWords, ...jlptWords];
  }
}

function saveWords(nextWords, requirePersistence = false) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(nextWords));
    byId("storage-warning").hidden = true;
  } catch {
    if (requirePersistence) return false;
    warnStorage("이 브라우저에 저장하지 못했어요. 이번에 바꾼 내용은 페이지를 닫으면 사라질 수 있어요.");
  }
  words = nextWords;
  render();
  return true;
}

function normalize(text) {
  return text.normalize("NFKC").toLowerCase()
    .replace(/[ァ-ヶ]/g, (kana) => String.fromCharCode(kana.charCodeAt(0) - 0x60));
}

function wordKey(word) {
  return JSON.stringify([normalize(word.term.trim()), normalize(word.reading.trim())]);
}

function newWordId() {
  return globalThis.crypto?.randomUUID?.() ?? Date.now() + "-" + Math.random();
}

function element(tag, className, content) {
  const node = document.createElement(tag);
  node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}

function setOptions(select, choices, defaultValue) {
  for (const [value, label] of Object.entries(choices)) {
    const option = element("option", "", label);
    option.value = value;
    select.append(option);
  }
  select.value = defaultValue;
}

function scoreText(word) {
  const correct = word.correctCount ?? 0;
  const wrong = word.wrongCount ?? 0;
  const attempts = correct + wrong;
  return "정답 " + correct + " · 오답 " + wrong + " · 정답률 " +
    (attempts ? Math.round(correct / attempts * 100) + "%" : "—");
}

function pronunciationButton(label, text, status) {
  const button = element("button", "speaker");
  button.type = "button";
  button.setAttribute("aria-label", label);
  const icon = element("span", "", "🔊");
  icon.setAttribute("aria-hidden", "true");
  button.append(icon);
  button.addEventListener("click", () => speakText(text, status));
  return button;
}

function renderReview() {
  const missed = words.filter((word) => word.wrongCount > 0);
  byId("review-start").disabled = !missed.some((word) => word.needsReview);
  byId("review-empty").hidden = missed.length > 0;
  byId("review-list").replaceChildren(...missed.map((word) => {
    const row = element("li", "word");
    const term = element("span", "term", word.term);
    term.lang = "ja";
    const details = element("div", "meaning");
    details.append(element("span", "", word.meaning), element("span", "word-stats",
      scoreText(word) + (word.needsReview ? " · 복습 필요" : "")));
    row.append(term, details);
    return row;
  }));
}

function matchesStudy(word, status) {
  if (status === "unlearned") return !word.learned;
  if (status === "wrong") return Boolean(word.needsReview);
  return true;
}

function filteredWords() {
  const query = normalize(search.value.trim());
  return words.filter((word) =>
    (!levelFilter.value || (word.level ?? "unclassified") === levelFilter.value) &&
    (!posFilter.value || (word.pos ?? "other") === posFilter.value) &&
    matchesStudy(word, studyFilter.value) &&
    fields.some((key) => normalize(word[key]).includes(query)));
}

function render() {
  const learned = words.filter((word) => word.learned).length;
  const rate = words.length ? Math.round(learned / words.length * 100) : 0;
  byId("total").textContent = words.length;
  byId("learned").textContent = learned;
  byId("rate").textContent = rate + "%";
  byId("progress").value = rate;

  const shown = filteredWords();
  const pages = Math.ceil(shown.length / pageSize);
  page = Math.max(0, Math.min(page, pages - 1));
  byId("word-pages").hidden = pages <= 1;
  byId("page-number").textContent = (page + 1) + " / " + pages;
  byId("prev-page").disabled = page === 0;
  byId("next-page").disabled = page >= pages - 1;
  const rows = shown.slice(page * pageSize, (page + 1) * pageSize).map((word) => {
    const row = element("li", "word");
    const japanese = element("div", "japanese");
    const pronunciation = element("div", "word-pronunciation");
    const term = element("span", "term", word.term);
    const reading = element("span", "reading", word.reading);
    term.lang = "ja";
    reading.lang = "ja";
    const speechStatus = element("p", "speech-status word-speech-status hint");
    speechStatus.setAttribute("role", "status");
    const speaker = pronunciationButton(word.term + " 발음 듣기", word.reading.trim() || word.term, speechStatus);
    pronunciation.append(term, speaker);
    japanese.append(pronunciation, reading);
    const actions = element("div", "word-actions");
    const edit = element("button", "", "수정");
    const remove = element("button", "delete", "삭제");
    edit.setAttribute("aria-label", word.term + " 수정");
    remove.setAttribute("aria-label", word.term + " 삭제");
    edit.addEventListener("click", () => openEditor(word));
    remove.addEventListener("click", () => {
      if (!window.confirm("‘" + word.term + "’ 단어를 삭제할까요?")) return;
      if (questionId === word.id) resetQuiz();
      saveWords(words.filter((entry) => entry.id !== word.id));
      byId("add").focus();
    });
    actions.append(edit, remove);
    const meaning = element("div", "meaning");
    meaning.append(element("span", "", word.meaning), element("span", "word-stats",
      levels[word.level ?? "unclassified"] + " · " + parts[word.pos ?? "other"]),
    element("span", "word-stats", scoreText(word)));
    row.append(japanese, meaning, actions);
    if (word.example || word.translation) {
      const example = element("details", "word-example");
      example.append(element("summary", "", "예문"));
      if (word.example) {
        const line = element("div", "example-line");
        const sentence = element("span", "", word.example);
        sentence.lang = "ja";
        line.append(sentence, pronunciationButton(word.term + " 예문 전체 듣기", word.example, speechStatus));
        example.append(line);
      }
      if (word.translation) example.append(element("p", "", word.translation));
      row.append(example);
    }
    row.append(speechStatus);
    return row;
  });
  list.replaceChildren(...rows);
  const empty = byId("empty");
  empty.hidden = shown.length > 0;
  empty.textContent = words.length ? "검색 결과가 없어요." : "아직 등록한 단어가 없어요. 첫 단어를 추가해 보세요.";
  byId("status").textContent = "표시할 단어 " + shown.length + "개";
  renderReview();
}

function openEditor(word) {
  editingId = word?.id ?? null;
  byId("editor-title").textContent = word ? "단어 수정" : "단어 추가";
  for (const key of fields) {
    const input = form.elements.namedItem(key);
    input.value = word?.[key] ?? "";
    input.setCustomValidity("");
  }
  for (const key of optionalFields) {
    const defaults = { pos: "other", level: "unclassified" };
    form.elements.namedItem(key).value = word?.[key] ?? defaults[key] ?? "";
  }
  editor.showModal();
  form.elements.namedItem("term").focus();
}

form.addEventListener("input", (event) => event.target.setCustomValidity(""));
form.addEventListener("submit", (event) => {
  event.preventDefault();
  const values = {};
  for (const key of fields) {
    const input = form.elements.namedItem(key);
    values[key] = input.value.trim();
    if (!values[key]) {
      input.setCustomValidity("공백 외의 글자를 입력해 주세요.");
      input.reportValidity();
      return;
    }
  }

  const existing = words.find((word) => word.id === editingId);
  for (const key of optionalFields) values[key] = form.elements.namedItem(key).value.trim();
  if (existing) {
    const changed = fields.some((key) => existing[key] !== values[key]);
    if (changed && questionId === existing.id) resetQuiz();
    const updated = { ...existing, ...values, learned: existing.learned && !changed };
    saveWords(words.map((word) => word.id === existing.id ? updated : word));
  } else {
    const id = newWordId();
    search.value = "";
    levelFilter.value = "";
    posFilter.value = "";
    studyFilter.value = "";
    page = 0;
    saveWords([{ id, ...values, learned: false }, ...words]);
  }
  editor.close();
  byId("add").focus();
});

function resetQuiz() {
  stopSpeech();
  questionId = null;
  quizQuestions = [];
  quizMode.disabled = quizScope.disabled = quizCount.disabled = false;
  byId("question").hidden = true;
  byId("quiz-intro").hidden = false;
  byId("start").hidden = false;
  byId("stop-quiz").hidden = true;
  byId("quiz-status").textContent = "";
  quizSpeechStatus.textContent = "";
}

function pickQuizQuestions(candidates, limit) {
  const buckets = new Map();
  for (const word of candidates) {
    const level = word.level ?? "unclassified";
    if (!buckets.has(level)) buckets.set(level, []);
    buckets.get(level).push(word);
  }

  // 오답이 범위 안에 있으면 임의의 한 자리에 복습 문제를 확보합니다.
  const reviewBuckets = new Map([...buckets].map(([level, entries]) =>
    [level, entries.filter((word) => word.needsReview)]).filter(([, entries]) => entries.length));
  function pick(bucketsToPick) {
    const levelsToPick = [...bucketsToPick.keys()];
    const level = levelsToPick[Math.floor(Math.random() * levelsToPick.length)];
    const entries = bucketsToPick.get(level);
    return entries[Math.floor(Math.random() * entries.length)];
  }

  const reviewWord = reviewBuckets.size ? pick(reviewBuckets) : null;
  const reviewPosition = reviewWord ? Math.floor(Math.random() * limit) : -1;
  if (reviewWord) {
    const level = reviewWord.level ?? "unclassified";
    const remaining = buckets.get(level).filter((word) => word.id !== reviewWord.id);
    if (remaining.length) buckets.set(level, remaining);
    else buckets.delete(level);
  }
  return Array.from({ length: limit }, (_, index) => {
    if (index === reviewPosition) return reviewWord.id;
    const word = pick(buckets);
    const level = word.level ?? "unclassified";
    const entries = buckets.get(level);
    entries.splice(entries.indexOf(word), 1);
    if (!entries.length) buckets.delete(level);
    return word.id;
  });
}

function startQuiz(onlyWrong = false) {
  resetQuiz();
  reviewOnly = onlyWrong;
  const candidates = onlyWrong ? words.filter((word) => matchesStudy(word, "wrong"))
    : quizScope.value === "filtered" ? filteredWords()
    : words.filter((word) => matchesStudy(word, quizScope.value));
  if (!candidates.length) {
    byId("quiz-status").textContent = "선택한 범위에 출제할 단어가 없어요.";
    byId("start").focus();
    return;
  }
  const requested = Number(quizCount.value);
  quizLimit = Math.min(requested, candidates.length);
  quizAnswered = quizCorrect = 0;
  quizQuestions = pickQuizQuestions(candidates, quizLimit);
  quizMode.disabled = quizScope.disabled = quizCount.disabled = true;
  if (quizLimit < requested) {
    byId("quiz-status").textContent = "선택한 범위에 있는 " + quizLimit + "개 단어로 출제해요.";
  }
  nextQuestion();
}

// 한 회차의 출제 목록을 시작할 때 정하므로 단어가 반복되지 않습니다.
function nextQuestion(pronunciationDelay = 0) {
  stopSpeech();
  const word = words.find((entry) => entry.id === quizQuestions[0]);
  if (!word) {
    resetQuiz();
    byId("quiz-status").textContent = quizAnswered + "문제 완료 · 정답 " + quizCorrect +
      " · 오답 " + (quizAnswered - quizCorrect);
    byId("start").focus();
    return;
  }
  questionId = word.id;
  byId("quiz-progress").textContent = (quizAnswered + 1) + " / " + quizLimit + " 문제";
  byId("quiz-level").textContent = levels[word.level] ?? levels.unclassified;
  quizSpeechStatus.textContent = "";
  byId("quiz-intro").hidden = true;
  byId("start").hidden = true;
  byId("stop-quiz").hidden = false;
  byId("question").hidden = false;
  byId("answer-panel").hidden = true;
  byId("reveal").hidden = false;
  const mode = quizMode.value;
  byId("quiz-instruction").textContent = (reviewOnly ? "오답 복습 · " : "") + instructions[mode];
  const prompt = byId("prompt");
  prompt.textContent = mode === "ko-ja" ? word.meaning : mode === "listen" ? "" : word.term;
  prompt.lang = mode === "ko-ja" ? "ko" : "ja";
  prompt.hidden = mode === "listen";
  byId("reading").hidden = mode !== "ja-ko";
  byId("reading").textContent = word.reading;
  byId("quiz-speak").hidden = mode === "ko-ja";
  byId("answer").textContent = "";
  (mode === "listen" ? byId("quiz-speak") : prompt).focus();
  if (mode !== "ko-ja") pronounceQuizWord(word, pronunciationDelay);
}

function grade(correct) {
  if (questionId === null || byId("answer-panel").hidden) return;
  stopSpeech();
  const pronunciationDelay = playFeedback(correct);
  quizAnswered += 1;
  quizCorrect += Number(correct);
  saveWords(words.map((word) => word.id === questionId ? {
    ...word,
    learned: Boolean(word.learned || correct),
    correctCount: (word.correctCount ?? 0) + Number(correct),
    wrongCount: (word.wrongCount ?? 0) + Number(!correct),
    needsReview: !correct,
  } : word));
  byId("quiz-status").textContent = correct ? "맞힌 단어를 기록했어요." : "다음 문제로 넘어갔어요.";
  quizQuestions.shift();
  // 퀴즈 중 단어장에서 삭제한 미출제 단어는 건너뜁니다.
  quizQuestions = quizQuestions.filter((id) => words.some((word) => word.id === id));
  quizLimit = quizAnswered + quizQuestions.length;
  nextQuestion(pronunciationDelay);
}

byId("add").addEventListener("click", () => openEditor());
byId("cancel").addEventListener("click", () => editor.close());
wordSpeed.addEventListener("change", () => { quizSpeed.value = wordSpeed.value; });
quizSpeed.addEventListener("change", () => { wordSpeed.value = quizSpeed.value; });
byId("quiz-speak").addEventListener("click", () => {
  const word = words.find((entry) => entry.id === questionId);
  if (word) pronounceQuizWord(word);
});
function resetPage() {
  page = 0;
  render();
}
search.addEventListener("input", resetPage);
levelFilter.addEventListener("change", resetPage);
posFilter.addEventListener("change", resetPage);
studyFilter.addEventListener("change", resetPage);
byId("prev-page").addEventListener("click", () => { page -= 1; render(); });
byId("next-page").addEventListener("click", () => { page += 1; render(); });
byId("start").addEventListener("click", () => startQuiz());
byId("stop-quiz").addEventListener("click", () => {
  resetQuiz();
  byId("start").focus();
});
byId("review-start").addEventListener("click", () => {
  window.location.hash = "quiz";
  startQuiz(true);
});
byId("reveal").addEventListener("click", () => {
  const word = words.find((entry) => entry.id === questionId);
  if (!word) return;
  const mode = quizMode.value;
  const answer = byId("answer");
  answer.lang = mode === "ko-ja" ? "ja" : "ko";
  answer.textContent = mode === "ko-ja" ? word.term + "（" + word.reading + "）" : word.meaning;
  if (mode === "listen") {
    byId("prompt").textContent = word.term;
    byId("prompt").hidden = false;
    byId("reading").hidden = false;
  }
  if (mode === "ko-ja") byId("quiz-speak").hidden = false;
  byId("answer-panel").hidden = false;
  byId("reveal").hidden = true;
  byId("answer").focus();
  if (mode === "ko-ja") pronounceQuizWord(word);
});
byId("correct").addEventListener("click", () => grade(true));
byId("miss").addEventListener("click", () => grade(false));
setOptions(levelFilter, { "": "전체", ...levels }, "");
setOptions(posFilter, { "": "전체", ...parts }, "");
setOptions(form.elements.namedItem("level"), levels, "unclassified");
setOptions(form.elements.namedItem("pos"), parts, "other");
render();
