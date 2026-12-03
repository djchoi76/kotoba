"use strict";

const byId = (id) => document.getElementById(id);
const storageKey = "kotoba.words.v1";
const list = byId("list");
const search = byId("search");
const editor = byId("editor");
const form = byId("word-form");
const fields = ["term", "reading", "meaning"];
const sampleWords = [
  { id: "sample-1", term: "桜", reading: "さくら", meaning: "벚꽃", learned: false },
  { id: "sample-2", term: "図書館", reading: "としょかん", meaning: "도서관", learned: false },
  { id: "sample-3", term: "朝ご飯", reading: "あさごはん", meaning: "아침밥", learned: false },
];
let words = loadWords();
let editingId = null;
let questionId = null;
let activeSpeech = null;
const synthesis = window.speechSynthesis;
const wordSpeed = byId("word-speed");
const quizSpeed = byId("quiz-speed");
const wordSpeechStatus = byId("word-speech-status");
const quizSpeechStatus = byId("quiz-speech-status");

function speakWord(word, status) {
  status.textContent = "";
  if (!synthesis || typeof window.SpeechSynthesisUtterance !== "function") {
    status.textContent = "이 브라우저에서는 발음 재생을 지원하지 않아요.";
    return;
  }

  // 음성 목록은 브라우저 시작 직후 늦게 준비될 수 있어 누를 때마다 확인합니다.
  const japaneseVoices = synthesis.getVoices().filter((voice) => /^ja(?:-|$)/i.test(voice.lang));
  const voice = japaneseVoices.find((entry) => entry.lang.toLowerCase() === "ja-jp") ?? japaneseVoices[0];
  if (!voice) {
    status.textContent = "사용할 수 있는 일본어 음성이 없어요. 기기의 일본어 음성 설정을 확인하거나 잠시 후 다시 눌러 주세요.";
    return;
  }

  activeSpeech = null;
  synthesis.cancel();
  const utterance = new window.SpeechSynthesisUtterance(word.reading.trim() || word.term);
  utterance.voice = voice;
  utterance.lang = voice.lang;
  utterance.rate = Number(wordSpeed.value);
  utterance.onend = () => {
    if (activeSpeech === utterance) activeSpeech = null;
  };
  utterance.onerror = () => {
    if (activeSpeech !== utterance) return;
    activeSpeech = null;
    status.textContent = "일본어 발음을 재생하지 못했어요. 기기의 음성 설정을 확인해 주세요.";
  };
  activeSpeech = utterance;
  synthesis.speak(utterance);
}

function warnStorage(message) {
  const warning = byId("storage-warning");
  warning.textContent = message;
  warning.hidden = false;
}

function loadWords() {
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved === null) return sampleWords;
    const parsed = JSON.parse(saved);
    if (!Array.isArray(parsed) || !parsed.every((word) =>
      word && ["id", ...fields].every((key) => typeof word[key] === "string"))) {
      throw new Error("저장 데이터 형식 오류");
    }
    return parsed;
  } catch {
    warnStorage("저장된 단어장을 불러오지 못했어요. 변경 전 브라우저의 저장 설정을 확인해 주세요.");
    return sampleWords;
  }
}

function saveWords(nextWords) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(nextWords));
    byId("storage-warning").hidden = true;
  } catch {
    warnStorage("이 브라우저에 저장하지 못했어요. 이번에 바꾼 내용은 페이지를 닫으면 사라질 수 있어요.");
  }
  words = nextWords;
  render();
}

function normalize(text) {
  return text.normalize("NFKC").toLowerCase()
    .replace(/[ァ-ヶ]/g, (kana) => String.fromCharCode(kana.charCodeAt(0) - 0x60));
}

function element(tag, className, content) {
  const node = document.createElement(tag);
  node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}

function render() {
  const learned = words.filter((word) => word.learned).length;
  const rate = words.length ? Math.round(learned / words.length * 100) : 0;
  byId("total").textContent = words.length;
  byId("learned").textContent = learned;
  byId("rate").textContent = rate + "%";
  byId("progress").value = rate;

  const query = normalize(search.value.trim());
  const shown = words.filter((word) => fields.some((key) => normalize(word[key]).includes(query)));
  const rows = shown.map((word) => {
    const row = element("li", "word");
    const japanese = element("div", "japanese");
    const pronunciation = element("div", "word-pronunciation");
    const term = element("span", "term", word.term);
    const reading = element("span", "reading", word.reading);
    term.lang = "ja";
    reading.lang = "ja";
    const speaker = element("button", "speaker");
    speaker.type = "button";
    speaker.setAttribute("aria-label", word.term + " 발음 듣기");
    const icon = element("span", "", "🔊");
    icon.setAttribute("aria-hidden", "true");
    speaker.append(icon);
    speaker.addEventListener("click", () => speakWord(word, wordSpeechStatus));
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
    row.append(japanese, element("span", "meaning", word.meaning), actions);
    return row;
  });
  list.replaceChildren(...rows);
  const empty = byId("empty");
  empty.hidden = shown.length > 0;
  empty.textContent = words.length ? "검색 결과가 없어요." : "아직 등록한 단어가 없어요. 첫 단어를 추가해 보세요.";
  byId("status").textContent = query ? "검색 결과 " + shown.length + "개" : "등록한 단어 " + words.length + "개";
}

function openEditor(word) {
  editingId = word?.id ?? null;
  byId("editor-title").textContent = word ? "단어 수정" : "단어 추가";
  for (const key of fields) {
    const input = form.elements.namedItem(key);
    input.value = word?.[key] ?? "";
    input.setCustomValidity("");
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
  if (existing) {
    const changed = fields.some((key) => existing[key] !== values[key]);
    if (changed && questionId === existing.id) resetQuiz();
    const updated = { ...existing, ...values, learned: existing.learned && !changed };
    saveWords(words.map((word) => word.id === existing.id ? updated : word));
  } else {
    const id = globalThis.crypto?.randomUUID?.() ?? Date.now() + "-" + Math.random();
    search.value = "";
    saveWords([{ id, ...values, learned: false }, ...words]);
  }
  editor.close();
  byId("add").focus();
});

function resetQuiz() {
  questionId = null;
  byId("question").hidden = true;
  byId("quiz-intro").hidden = false;
  byId("start").hidden = false;
  byId("quiz-status").textContent = "";
}

// 정답을 확인한 뒤 직접 채점하고 다음 무작위 문제로 넘어갑니다.
function nextQuestion() {
  if (!words.length) {
    byId("quiz-status").textContent = "단어장에 단어를 추가하면 퀴즈를 시작할 수 있어요.";
    return;
  }
  const pool = words.length > 1 ? words.filter((word) => word.id !== questionId) : words;
  const word = pool[Math.floor(Math.random() * pool.length)];
  questionId = word.id;
  quizSpeechStatus.textContent = "";
  byId("quiz-intro").hidden = true;
  byId("start").hidden = true;
  byId("question").hidden = false;
  byId("answer-panel").hidden = true;
  byId("reveal").hidden = false;
  byId("prompt").textContent = word.term;
  byId("reading").textContent = word.reading;
  byId("answer").textContent = "";
  byId("prompt").focus();
}

function grade(correct) {
  if (byId("answer-panel").hidden) return;
  if (correct) {
    saveWords(words.map((word) => word.id === questionId ? { ...word, learned: true } : word));
  }
  byId("quiz-status").textContent = correct ? "맞힌 단어를 기록했어요." : "다음 문제로 넘어갔어요.";
  nextQuestion();
}

byId("add").addEventListener("click", () => openEditor());
byId("cancel").addEventListener("click", () => editor.close());
wordSpeed.addEventListener("change", () => { quizSpeed.value = wordSpeed.value; });
quizSpeed.addEventListener("change", () => { wordSpeed.value = quizSpeed.value; });
byId("quiz-speak").addEventListener("click", () => {
  const word = words.find((entry) => entry.id === questionId);
  if (word) speakWord(word, quizSpeechStatus);
});
search.addEventListener("input", render);
byId("start").addEventListener("click", () => {
  byId("quiz-status").textContent = "";
  nextQuestion();
});
byId("reveal").addEventListener("click", () => {
  const word = words.find((entry) => entry.id === questionId);
  if (!word) return;
  byId("answer").textContent = word.meaning;
  byId("answer-panel").hidden = false;
  byId("reveal").hidden = true;
  byId("answer").focus();
});
byId("correct").addEventListener("click", () => grade(true));
byId("miss").addEventListener("click", () => grade(false));
render();
