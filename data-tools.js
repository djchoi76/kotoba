"use strict";

const columns = {
  term: "단어", reading: "후리가나", meaning: "한국어 뜻", pos: "품사",
  level: "JLPT 레벨", example: "예문", translation: "예문 번역",
};
const columnKeys = Object.keys(columns);
const maxLengths = { term: 100, reading: 100, meaning: 200, example: 500, translation: 500 };
const backupKey = "kotoba.previous-backup.v1";
const fileLimit = 10 * 1024 * 1024;
const rowLimit = 50000;
const importFile = byId("import-file");
const restoreFile = byId("restore-file");
let pendingImport = null;
let pendingRestore = null;
let previewBase = null;

function checkFile(file, supported, label) {
  if (!supported.test(file.name)) throw new Error(label);
  if (!file.size || file.size > fileLimit) throw new Error("비어 있거나 10MB를 초과한 파일이에요.");
}

// 따옴표, 필드 내 쉼표와 줄바꿈을 포함한 CSV를 읽고 잘못된 인용을 찾습니다.
function readCsv(source) {
  const rows = [];
  const field = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))([,]|\r\n|[\r\n]|$)/y;
  let row = [];
  while (field.lastIndex < source.length) {
    const match = field.exec(source);
    if (!match) throw new Error((rows.length + 1) + "행의 CSV 따옴표 형식을 확인해 주세요.");
    row.push(match[1] === undefined ? match[2] : match[1].replaceAll('""', '"'));
    if (match[3] === ",") {
      if (field.lastIndex !== source.length) continue;
      row.push("");
    }
    rows.push(row);
    if (rows.length > rowLimit + 1) throw new Error("한 파일에서 최대 50,000행까지 가져올 수 있어요.");
    row = [];
  }
  return rows;
}

function spreadsheetLibrary() {
  if (!window.XLSX) throw new Error("엑셀 모듈을 불러오지 못했어요. 프로젝트 파일을 확인해 주세요.");
  return window.XLSX;
}

function readWorkbook(bytes) {
  const xlsx = spreadsheetLibrary();
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error("올바른 .xlsx 파일을 선택해 주세요.");
  let workbook;
  try {
    workbook = xlsx.read(bytes, { sheets: 0, sheetRows: rowLimit + 2, cellHTML: false });
  } catch {
    throw new Error("엑셀 파일을 읽지 못했어요. 손상되었거나 암호가 걸려 있는지 확인해 주세요.");
  }
  if (workbook.bookType !== "xlsx") throw new Error("파일을 엑셀 통합 문서(.xlsx)로 저장해 주세요.");
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet?.["!ref"]) return { rows: [], formulaRows: new Set() };
  const range = xlsx.utils.decode_range(sheet["!ref"]);
  const fullRange = xlsx.utils.decode_range(sheet["!fullref"] ?? sheet["!ref"]);
  if (fullRange.e.r > rowLimit || fullRange.e.c >= 100) {
    throw new Error("첫 시트는 제목 아래 최대 50,000행, 100열까지 읽을 수 있어요.");
  }
  const formulaRows = new Set();
  for (const [address, cell] of Object.entries(sheet)) {
    if (!address.startsWith("!") && (cell.f !== undefined || cell.F !== undefined || cell.t === "e")) {
      formulaRows.add(xlsx.utils.decode_cell(address).r + 1);
    }
  }
  const rows = xlsx.utils.sheet_to_json(sheet, {
    header: 1, defval: "", raw: false, blankrows: true, range: { s: { r: 0, c: 0 }, e: range.e },
  });
  return { rows, formulaRows };
}

function csvUnescape(value) {
  return /^'\s*[=+\-@'\t\r\n]/u.test(value) ? value.slice(1) : value;
}

function validateTable(rows, formulaRows, isCsv) {
  if (!rows.length) throw new Error("첫 행에 열 제목을 입력해 주세요.");
  const headings = rows[0].map((value) => normalize(String(value).trim()));
  const indexes = new Map();
  for (const key of columnKeys) {
    const aliases = [normalize(columns[key]), key];
    if (key === "term") aliases.push("일본어 단어");
    if (key === "level") aliases.push("jlpt 난이도");
    const matches = headings.flatMap((name, index) => aliases.includes(name) ? [index] : []);
    if (matches.length > 1) throw new Error("열 제목 ‘" + columns[key] + "’이 중복됐어요.");
    if (matches.length) indexes.set(key, matches[0]);
  }
  if (formulaRows.has(1) || fields.some((key) => !indexes.has(key))) {
    throw new Error("제목 행에 단어, 후리가나, 한국어 뜻 열이 필요해요.");
  }

  const entries = [];
  const errors = [];
  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i];
    if (!formulaRows.has(i + 1) && row.every((cell) => !String(cell).trim())) continue;
    const values = {};
    const problems = [];
    if (formulaRows.has(i + 1)) problems.push("수식 또는 엑셀 오류 값을 일반 텍스트로 바꿔 주세요");
    for (const [key, column] of indexes) {
      const raw = String(row[column] ?? "");
      const value = (isCsv ? csvUnescape(raw) : raw).trim();
      if (fields.includes(key) && !value) problems.push(columns[key] + "이(가) 비어 있어요");
      if (value.length > maxLengths[key]) problems.push(columns[key] + "의 글자 수가 너무 많아요");
      if (key === "pos" || key === "level") {
        const choices = key === "pos" ? parts : levels;
        const code = Object.keys(choices).find((item) => normalize(item) === normalize(value) || choices[item] === value);
        if (value && !code) problems.push(columns[key] + " 값 ‘" + value + "’을(를) 확인해 주세요");
        values[key] = code ?? (key === "pos" ? "other" : "unclassified");
      } else {
        values[key] = value;
      }
    }
    if (problems.length) errors.push((i + 1) + "행 · " + problems.join(" / "));
    else entries.push({ row: i + 1, values });
  }
  return { entries, errors };
}

function wordKey(word) {
  return JSON.stringify([normalize(word.term.trim()), normalize(word.reading.trim())]);
}

function planImport(entries, existing, overwrite) {
  const positions = new Map();
  existing.forEach((word, index) => {
    const key = wordKey(word);
    if (!positions.has(key)) positions.set(key, index);
  });
  const next = existing.slice();
  const records = [];
  let added = 0;
  let updated = 0;
  let skipped = 0;
  for (const entry of entries) {
    const key = wordKey(entry.values);
    const index = positions.get(key);
    let action;
    if (index === undefined) {
      positions.set(key, next.length);
      next.push({ pos: "other", level: "unclassified", ...entry.values });
      action = "신규";
      added += 1;
    } else if (overwrite) {
      next[index] = { ...next[index], ...entry.values };
      action = "중복 · 덮어쓰기";
      updated += 1;
    } else {
      action = "중복 · 건너뛰기";
      skipped += 1;
    }
    records.push({ ...entry, action });
  }
  return { next, records, added, updated, skipped };
}

function showImport() {
  const { entries, errors } = pendingImport;
  previewBase = words;
  const plan = planImport(entries, words, byId("duplicate-policy").value === "overwrite");
  byId("import-preview").hidden = !entries.length;
  byId("apply-import").disabled = !plan.added && !plan.updated;
  byId("import-status").textContent = entries.length || errors.length
    ? "신규 " + plan.added + "행 · 덮어쓰기 " + plan.updated + "행 · 건너뛰기 " + plan.skipped + "행 · 오류 " + errors.length + "행"
    : "가져올 데이터 행이 없어요.";
  byId("import-errors").hidden = !errors.length;
  byId("import-errors").open = Boolean(errors.length);
  byId("import-error-title").textContent = "오류 " + errors.length + "행" + (errors.length > 100 ? " · 처음 100개 표시" : "");
  byId("import-error-list").replaceChildren(...errors.slice(0, 100).map((error) => element("li", "", error)));
  byId("import-rows").replaceChildren(...plan.records.slice(0, 20).map(({ row, values, action }) => {
    const tr = element("tr", "");
    const cells = [row, ...columnKeys.map((key) => {
      if (key === "pos") return parts[values[key]] ?? "";
      if (key === "level") return levels[values[key]] ?? "";
      return values[key] ?? "";
    }), action];
    tr.append(...cells.map((value) => element("td", "", value)));
    return tr;
  }));
}

importFile.addEventListener("change", async () => {
  pendingImport = null;
  byId("import-preview").hidden = byId("import-errors").hidden = true;
  const file = importFile.files[0];
  const status = byId("import-status");
  status.textContent = file ? "파일을 읽고 있어요." : "";
  if (!file) return;
  try {
    checkFile(file, /\.(xlsx|csv)$/i, ".xlsx 또는 .csv 파일을 선택해 주세요.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (importFile.files[0] !== file) return;
    const csv = /\.csv$/i.test(file.name);
    let table;
    if (csv) {
      let source;
      try {
        source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        throw new Error("CSV를 UTF-8 형식으로 다시 저장해 주세요.");
      }
      table = { rows: readCsv(source), formulaRows: new Set() };
    } else {
      table = readWorkbook(bytes);
    }
    pendingImport = validateTable(table.rows, table.formulaRows, csv);
    showImport();
  } catch (error) {
    if (importFile.files[0] === file) status.textContent = error.message;
  }
});

byId("duplicate-policy").addEventListener("change", () => {
  if (pendingImport) showImport();
});

byId("apply-import").addEventListener("click", () => {
  if (!pendingImport) return;
  const status = byId("import-status");
  if (previewBase !== words) {
    showImport();
    status.textContent = "단어장이 변경되어 미리보기를 갱신했어요. 다시 확인하고 적용해 주세요. " + status.textContent;
    return;
  }
  const plan = planImport(pendingImport.entries, words, byId("duplicate-policy").value === "overwrite");
  if (!plan.added && !plan.updated) return;
  const next = plan.next.map((word) => word.id ? word : { ...word, id: newWordId(), learned: false });
  if (!saveWords(next, true)) {
    status.textContent = "브라우저 저장 공간을 확인해 주세요. 단어장을 변경하지 못했어요.";
    return;
  }
  resetQuiz();
  const excluded = pendingImport.errors.length;
  pendingImport = null;
  importFile.value = "";
  byId("import-preview").hidden = true;
  status.textContent = "가져오기 완료 · 신규 " + plan.added + "개 · 덮어쓰기 " + plan.updated +
    "행 · 중복 건너뛰기 " + plan.skipped + "행 · 오류 제외 " + excluded + "행";
});

function exportRows(entries) {
  return [Object.values(columns), ...entries.map((word) => columnKeys.map((key) => {
    if (key === "pos") return parts[word.pos ?? "other"];
    if (key === "level") return levels[word.level ?? "unclassified"];
    return word[key] ?? "";
  }))];
}

function download(data, name, type) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const link = element("a", "");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function exportWorkbook(rows, name) {
  const xlsx = spreadsheetLibrary();
  const workbook = xlsx.utils.book_new();
  const sheet = xlsx.utils.aoa_to_sheet(rows);
  sheet["!cols"] = [18, 22, 26, 14, 14, 45, 45].map((wch) => ({ wch }));
  xlsx.utils.book_append_sheet(workbook, sheet, "단어장");
  download(xlsx.write(workbook, { type: "array", bookType: "xlsx" }), name,
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
}

function csvCell(value) {
  // 스프레드시트에서 수식으로 해석될 수 있는 텍스트에 작은따옴표를 붙입니다.
  const safe = /^\s*[=+\-@'\t\r\n]/u.test(value) ? "'" + value : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}

function backupJson(entries) {
  return JSON.stringify({ app: "kotoba", version: 1, words: entries }, null, 2);
}

function validateBackup(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("JSON을 읽을 수 없어요. 코토바에서 다운로드한 백업 파일을 선택해 주세요.");
  }
  if (data?.app !== "kotoba" || data.version !== 1 || !Array.isArray(data.words)) {
    throw new Error("지원하는 코토바 백업 형식이 아니에요.");
  }
  const ids = new Set();
  for (const [index, word] of data.words.entries()) {
    if (!word || typeof word.id !== "string" || !word.id.trim() || ids.has(word.id) ||
      fields.some((key) => typeof word[key] !== "string" || !word[key].trim()) ||
      optionalFields.some((key) => word[key] !== undefined && typeof word[key] !== "string") ||
      (word.pos !== undefined && !Object.hasOwn(parts, word.pos)) ||
      (word.level !== undefined && !Object.hasOwn(levels, word.level)) ||
      ["learned", "needsReview"].some((key) => word[key] !== undefined && typeof word[key] !== "boolean") ||
      ["correctCount", "wrongCount"].some((key) => word[key] !== undefined &&
        (!Number.isSafeInteger(word[key]) || word[key] < 0))) {
      throw new Error("백업의 " + (index + 1) + "번째 단어 또는 학습 기록 형식이 올바르지 않아요.");
    }
    ids.add(word.id);
  }
  return data.words;
}

function downloadBackup(text, name = "kotoba-backup.json") {
  download(text, name, "application/json;charset=utf-8");
}

function exportFile(action, statusId = "export-status") {
  const status = byId(statusId);
  status.textContent = "";
  try {
    action();
    status.textContent = "다운로드를 요청했어요.";
  } catch {
    status.textContent = "다운로드하지 못했어요. 브라우저의 다운로드 설정과 프로젝트 파일을 확인해 주세요.";
  }
}

byId("download-template").addEventListener("click", () => exportFile(
  () => exportWorkbook(exportRows([]), "kotoba-template.xlsx"), "import-status"));
byId("export-xlsx").addEventListener("click", () => exportFile(
  () => exportWorkbook(exportRows(words), "kotoba-words.xlsx")));
byId("export-csv").addEventListener("click", () => exportFile(() => {
  const csv = exportRows(words).map((row) => row.map(csvCell).join(",")).join("\r\n");
  download("\ufeff" + csv, "kotoba-words.csv", "text/csv;charset=utf-8");
}));
byId("download-backup").addEventListener("click", () => exportFile(
  () => downloadBackup(backupJson(words)), "restore-status"));

restoreFile.addEventListener("change", async () => {
  pendingRestore = null;
  byId("apply-restore").hidden = true;
  const file = restoreFile.files[0];
  const status = byId("restore-status");
  status.textContent = file ? "백업을 검사하고 있어요." : "";
  if (!file) return;
  try {
    checkFile(file, /\.json$/i, ".json 백업 파일을 선택해 주세요.");
    const text = await file.text();
    if (restoreFile.files[0] !== file) return;
    pendingRestore = validateBackup(text.replace(/^\ufeff/, ""));
    byId("apply-restore").hidden = false;
    status.textContent = "복원할 단어 " + pendingRestore.length + "개를 확인했어요. 복원하면 현재 단어장과 학습 기록이 교체됩니다.";
  } catch (error) {
    if (restoreFile.files[0] === file) status.textContent = error.message;
  }
});

byId("apply-restore").addEventListener("click", () => {
  if (!pendingRestore || !window.confirm(
    "현재 단어장과 학습 기록을 백업한 뒤, 선택한 파일의 단어 " + pendingRestore.length + "개로 복원할까요?")) return;
  const status = byId("restore-status");
  const previous = backupJson(words);
  try {
    localStorage.setItem(backupKey, previous);
    byId("download-previous").hidden = false;
    downloadBackup(previous, "kotoba-before-restore.json");
  } catch {
    status.textContent = "복원 직전 백업을 준비하지 못했어요. 현재 데이터는 그대로예요.";
    return;
  }
  if (!saveWords(pendingRestore, true)) {
    status.textContent = "브라우저 저장 공간이 부족해 복원하지 못했어요. 현재 데이터는 그대로예요.";
    return;
  }
  resetQuiz();
  pendingRestore = null;
  restoreFile.value = "";
  byId("apply-restore").hidden = true;
  status.textContent = "단어 " + words.length + "개와 학습 기록을 복원했어요. 복원 직전 백업도 저장했어요.";
});

byId("download-previous").addEventListener("click", () => exportFile(() => {
  const previous = localStorage.getItem(backupKey);
  if (!previous) throw new Error("백업 없음");
  downloadBackup(previous, "kotoba-before-restore.json");
}, "restore-status"));
try {
  byId("download-previous").hidden = !localStorage.getItem(backupKey);
} catch {
  byId("download-previous").hidden = true;
}
