"use strict";

/**
 * Black-box Acceptance & Regression Suite for Weekly Schedule Rollover Reset
 * on "Đăng kí lịch" across:
 *   - sheet/Cay Tram/Mã.js (NVK)
 *   - sheet/LVT/Mã.js (LVT)
 *   - WEB Công Lương/Mã.js (central web app sync & compaction)
 *
 * Covers SPEC.md §4.1 Cases 1–4 with zero external dependencies.
 */

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT_DIR = path.resolve(__dirname, "..");

function resolveBranchScriptPath(envKey, relSegments) {
  if (process.env[envKey]) return process.env[envKey];
  const sibling = path.resolve(ROOT_DIR, "..", ...relSegments);
  if (fs.existsSync(sibling)) return sibling;
  return path.join(ROOT_DIR, ...relSegments);
}

const CAY_TRAM_MA_PATH = resolveBranchScriptPath("DQ_CAY_TRAM_MA", ["sheet", "Cay Tram", "Mã.js"]);
const LVT_MA_PATH = resolveBranchScriptPath("DQ_LVT_MA", ["sheet", "LVT", "Mã.js"]);
const WEB_MA_PATH = path.join(ROOT_DIR, "Mã.js");

const NVK_BOOK_ID = "1IirHRGyc462QGDjLREEQSl5EPZEPI7HzFkBcXc5hrzk";
const LVT_BOOK_ID = "1OzFUi4PZBxShnLezj_BWBJ40rOkysZwzKs_psKvRJSM";

// ============================================================================
// Stateful GAS Mock (SpreadsheetApp / Sheet / Range / Utilities / Properties)
// ============================================================================

function colLettersToNum(letters) {
  let n = 0;
  const s = String(letters || "").toUpperCase();
  for (let i = 0; i < s.length; i++) {
    n = n * 26 + (s.charCodeAt(i) - 64);
  }
  return n;
}

function numToColLetters(num) {
  let n = num;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function parseA1Notation(a1) {
  const m = String(a1 || "").trim().match(/^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/i);
  if (!m) throw new Error("Invalid A1 notation: " + a1);
  const c1 = colLettersToNum(m[1]);
  const r1 = Number(m[2]);
  const c2 = m[3] ? colLettersToNum(m[3]) : c1;
  const r2 = m[4] ? Number(m[4]) : r1;
  return {
    row: Math.min(r1, r2),
    col: Math.min(c1, c2),
    numRows: Math.abs(r2 - r1) + 1,
    numCols: Math.abs(c2 - c1) + 1,
  };
}

function formatGasDate(dateValue, tz, fmt) {
  const d = dateValue instanceof Date ? dateValue : new Date(dateValue);
  if (isNaN(d.getTime())) return "";
  const offsetMs = /Ho_Chi_Minh|Asia\/Bangkok|\+07/i.test(String(tz || "")) ? 7 * 3600000 : 0;
  const shifted = new Date(d.getTime() + offsetMs);
  const yyyy = String(shifted.getUTCFullYear()).padStart(4, "0");
  const MM = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(shifted.getUTCDate()).padStart(2, "0");
  const day = String(shifted.getUTCDate());
  const HH = String(shifted.getUTCHours()).padStart(2, "0");
  const mm = String(shifted.getUTCMinutes()).padStart(2, "0");
  const ss = String(shifted.getUTCSeconds()).padStart(2, "0");
  return String(fmt || "yyyy-MM-dd")
    .replace(/yyyy/g, yyyy)
    .replace(/MM/g, MM)
    .replace(/dd/g, dd)
    .replace(/\bd\b/g, day)
    .replace(/HH/g, HH)
    .replace(/mm/g, mm)
    .replace(/ss/g, ss);
}

function isNonEmptyCell(v) {
  return v !== "" && v !== null && v !== undefined;
}

function cloneCellValue(v) {
  return v instanceof Date ? new Date(v.getTime()) : v;
}

function createSheetMock(book, name, initialRows = [[]], opts = {}) {
  const rowsData = Array.isArray(initialRows) && initialRows.length ? initialRows : [[]];
  const initRowsCount = Math.max(opts.maxRows || 0, rowsData.length, 1);
  const dataMaxCols = rowsData.reduce((m, r) => Math.max(m, (r || []).length), 0);
  const initColsCount = Math.max(opts.maxCols || 0, dataMaxCols, 1);

  const formBoundSet = new Set(opts.formBoundCols || []);
  const hiddenColSet = new Set(opts.hiddenCols || []);
  const hiddenRowSet = new Set(opts.hiddenRows || []);

  let sheetName = name;
  const sheetId = opts.sheetId || book._nextSheetId();
  let frozenRows = opts.frozenRows || 0;
  let frozenCols = opts.frozenCols || 0;
  let isHiddenSheet = Boolean(opts.hidden);
  let formUrl = opts.formUrl !== undefined ? opts.formUrl : null;
  let charts = [];
  let conditionalRules = [];
  let merges = []; // [{ r1, c1, r2, c2 }]

  // Per-column & per-row state tracked across shifts
  const colMeta = Array.from({ length: initColsCount }, (_, idx) => ({
    formBound: formBoundSet.has(idx + 1),
    hidden: hiddenColSet.has(idx + 1),
    width: 120,
  }));
  const rowMeta = Array.from({ length: initRowsCount }, (_, idx) => ({
    hidden: hiddenRowSet.has(idx + 1),
    height: 24,
  }));

  function blankCell() {
    return { value: "", formula: "", format: "", background: "#FFFFFF", validation: null, note: "" };
  }

  const cells = Array.from({ length: initRowsCount }, (_, r) =>
    Array.from({ length: initColsCount }, (_, c) => {
      const cell = blankCell();
      const raw = rowsData[r] && rowsData[r][c] !== undefined ? rowsData[r][c] : "";
      if (typeof raw === "string" && raw.startsWith("=")) {
        cell.formula = raw;
        cell.value = "";
      } else {
        cell.value = cloneCellValue(raw);
      }
      return cell;
    }),
  );

  function ensureGrid(minRows, minCols) {
    while (cells.length < minRows) {
      cells.push(Array.from({ length: colMeta.length }, blankCell));
      rowMeta.push({ hidden: false, height: 24 });
    }
    while (colMeta.length < minCols) {
      colMeta.push({ formBound: false, hidden: false, width: 120 });
      for (let r = 0; r < cells.length; r++) cells[r].push(blankCell());
    }
  }

  function getLastRow() {
    for (let r = cells.length - 1; r >= 0; r--) {
      if (cells[r].some((cell) => isNonEmptyCell(cell.value) || isNonEmptyCell(cell.formula))) {
        return r + 1;
      }
    }
    return 0;
  }

  function getLastColumn() {
    let maxC = 0;
    for (let r = 0; r < cells.length; r++) {
      for (let c = colMeta.length - 1; c >= maxC; c--) {
        const cell = cells[r][c];
        if (isNonEmptyCell(cell.value) || isNonEmptyCell(cell.formula)) {
          maxC = c + 1;
          break;
        }
      }
    }
    return maxC;
  }

  function makeRange(startRow, startCol, numRows, numCols) {
    if (startRow < 1 || startCol < 1 || numRows < 1 || numCols < 1) {
      throw new Error(`Invalid range (${startRow}, ${startCol}, ${numRows}, ${numCols}) on ${sheetName}`);
    }
    ensureGrid(startRow + numRows - 1, startCol + numCols - 1);

    const range = {
      getRow: () => startRow,
      getColumn: () => startCol,
      getLastRow: () => startRow + numRows - 1,
      getLastColumn: () => startCol + numCols - 1,
      getNumRows: () => numRows,
      getNumColumns: () => numCols,
      getSheet: () => sheet,
      getA1Notation: () => {
        const a = `${numToColLetters(startCol)}${startRow}`;
        const b = `${numToColLetters(startCol + numCols - 1)}${startRow + numRows - 1}`;
        return numRows === 1 && numCols === 1 ? a : `${a}:${b}`;
      },
      offset: (rOff, cOff, nr = numRows, nc = numCols) =>
        makeRange(startRow + rOff, startCol + cOff, nr, nc),
      getValues: () => {
        const out = [];
        for (let r = 0; r < numRows; r++) {
          const row = [];
          for (let c = 0; c < numCols; c++) {
            const cell = cells[startRow - 1 + r][startCol - 1 + c];
            row.push(cloneCellValue(cell.value));
          }
          out.push(row);
        }
        return out;
      },
      getValue: () => range.getValues()[0][0],
      setValues: (vals) => {
        if (!Array.isArray(vals) || vals.length !== numRows) {
          throw new Error(`setValues row count mismatch: expected ${numRows}, got ${vals && vals.length}`);
        }
        for (let r = 0; r < numRows; r++) {
          if (!Array.isArray(vals[r]) || vals[r].length !== numCols) {
            throw new Error(`setValues col count mismatch at row ${r}: expected ${numCols}, got ${vals[r] && vals[r].length}`);
          }
          for (let c = 0; c < numCols; c++) {
            const cell = cells[startRow - 1 + r][startCol - 1 + c];
            const v = vals[r][c];
            if (typeof v === "string" && v.startsWith("=")) {
              cell.formula = v;
              cell.value = "";
            } else {
              cell.formula = "";
              cell.value = v == null ? "" : cloneCellValue(v);
            }
          }
        }
        return range;
      },
      setValue: (v) => range.setValues(Array.from({ length: numRows }, () => Array(numCols).fill(v))),
      getDisplayValues: () => {
        const out = [];
        for (let r = 0; r < numRows; r++) {
          const row = [];
          for (let c = 0; c < numCols; c++) {
            const cell = cells[startRow - 1 + r][startCol - 1 + c];
            if (cell.value instanceof Date) {
              const fmt = cell.format && /HH|mm/i.test(cell.format) ? "dd/MM/yyyy HH:mm:ss" : "dd/MM/yyyy";
              row.push(formatGasDate(cell.value, "Asia/Ho_Chi_Minh", fmt));
            } else if (cell.formula) {
              row.push(String(cell.value !== "" ? cell.value : cell.formula));
            } else {
              row.push(cell.value == null ? "" : String(cell.value));
            }
          }
          out.push(row);
        }
        return out;
      },
      getDisplayValue: () => range.getDisplayValues()[0][0],
      getFormulas: () => {
        const out = [];
        for (let r = 0; r < numRows; r++) {
          const row = [];
          for (let c = 0; c < numCols; c++) {
            row.push(cells[startRow - 1 + r][startCol - 1 + c].formula || "");
          }
          out.push(row);
        }
        return out;
      },
      getFormula: () => range.getFormulas()[0][0],
      setFormula: (f) => {
        for (let r = 0; r < numRows; r++) {
          for (let c = 0; c < numCols; c++) {
            cells[startRow - 1 + r][startCol - 1 + c].formula = String(f || "");
            cells[startRow - 1 + r][startCol - 1 + c].value = "";
          }
        }
        return range;
      },
      setFormulas: (fs) => {
        for (let r = 0; r < numRows; r++) {
          for (let c = 0; c < numCols; c++) {
            cells[startRow - 1 + r][startCol - 1 + c].formula = String(fs[r][c] || "");
          }
        }
        return range;
      },
      setFormulaR1C1: (f) => range.setFormula(f),
      setFormulasR1C1: (fs) => range.setFormulas(fs),
      getNumberFormats: () =>
        Array.from({ length: numRows }, (_, r) =>
          Array.from({ length: numCols }, (_, c) => cells[startRow - 1 + r][startCol - 1 + c].format || ""),
        ),
      setNumberFormat: (fmt) => {
        for (let r = 0; r < numRows; r++) {
          for (let c = 0; c < numCols; c++) {
            cells[startRow - 1 + r][startCol - 1 + c].format = fmt || "";
          }
        }
        return range;
      },
      setNumberFormats: (fmts) => {
        for (let r = 0; r < numRows; r++) {
          for (let c = 0; c < numCols; c++) {
            cells[startRow - 1 + r][startCol - 1 + c].format = (fmts[r] && fmts[r][c]) || "";
          }
        }
        return range;
      },
      getBackgrounds: () =>
        Array.from({ length: numRows }, (_, r) =>
          Array.from({ length: numCols }, (_, c) => cells[startRow - 1 + r][startCol - 1 + c].background || "#FFFFFF"),
        ),
      setBackground: (bg) => {
        for (let r = 0; r < numRows; r++) {
          for (let c = 0; c < numCols; c++) {
            cells[startRow - 1 + r][startCol - 1 + c].background = bg || "#FFFFFF";
          }
        }
        return range;
      },
      setBackgrounds: (bgs) => {
        for (let r = 0; r < numRows; r++) {
          for (let c = 0; c < numCols; c++) {
            cells[startRow - 1 + r][startCol - 1 + c].background = (bgs[r] && bgs[r][c]) || "#FFFFFF";
          }
        }
        return range;
      },
      getDataValidations: () =>
        Array.from({ length: numRows }, (_, r) =>
          Array.from({ length: numCols }, (_, c) => cells[startRow - 1 + r][startCol - 1 + c].validation || null),
        ),
      setDataValidation: (rule) => {
        for (let r = 0; r < numRows; r++) {
          for (let c = 0; c < numCols; c++) {
            cells[startRow - 1 + r][startCol - 1 + c].validation = rule || null;
          }
        }
        return range;
      },
      setDataValidations: (rules) => {
        for (let r = 0; r < numRows; r++) {
          for (let c = 0; c < numCols; c++) {
            cells[startRow - 1 + r][startCol - 1 + c].validation = (rules[r] && rules[r][c]) || null;
          }
        }
        return range;
      },
      clearDataValidations: () => {
        for (let r = 0; r < numRows; r++) {
          for (let c = 0; c < numCols; c++) {
            cells[startRow - 1 + r][startCol - 1 + c].validation = null;
          }
        }
        return range;
      },
      clearContent: () => {
        for (let r = 0; r < numRows; r++) {
          for (let c = 0; c < numCols; c++) {
            cells[startRow - 1 + r][startCol - 1 + c].value = "";
            cells[startRow - 1 + r][startCol - 1 + c].formula = "";
          }
        }
        return range;
      },
      clearFormat: () => {
        for (let r = 0; r < numRows; r++) {
          for (let c = 0; c < numCols; c++) {
            cells[startRow - 1 + r][startCol - 1 + c].format = "";
            cells[startRow - 1 + r][startCol - 1 + c].background = "#FFFFFF";
          }
        }
        return range;
      },
      clear: () => range.clearContent().clearFormat().clearDataValidations(),
      merge: () => {
        const r1 = startRow, c1 = startCol, r2 = startRow + numRows - 1, c2 = startCol + numCols - 1;
        if (!merges.some((m) => m.r1 === r1 && m.c1 === c1 && m.r2 === r2 && m.c2 === c2)) {
          merges.push({ r1, c1, r2, c2 });
        }
        return range;
      },
      mergeVertically: () => {
        for (let c = startCol; c < startCol + numCols; c++) {
          makeRange(startRow, c, numRows, 1).merge();
        }
        return range;
      },
      mergeAcross: () => {
        for (let r = startRow; r < startRow + numRows; r++) {
          makeRange(r, startCol, 1, numCols).merge();
        }
        return range;
      },
      breakApart: () => {
        const r1 = startRow, c1 = startCol, r2 = startRow + numRows - 1, c2 = startCol + numCols - 1;
        merges = merges.filter((m) => m.r2 < r1 || m.r1 > r2 || m.c2 < c1 || m.c1 > c2);
        return range;
      },
      isPartOfMerge: () => {
        const r1 = startRow, c1 = startCol, r2 = startRow + numRows - 1, c2 = startCol + numCols - 1;
        return merges.some((m) => !(m.r2 < r1 || m.r1 > r2 || m.c2 < c1 || m.c1 > c2));
      },
      getMergedRanges: () => {
        const r1 = startRow, c1 = startCol, r2 = startRow + numRows - 1, c2 = startCol + numCols - 1;
        return merges
          .filter((m) => !(m.r2 < r1 || m.r1 > r2 || m.c2 < c1 || m.c1 > c2))
          .map((m) => makeRange(m.r1, m.c1, m.r2 - m.r1 + 1, m.c2 - m.c1 + 1));
      },
      setNote: (note) => {
        cells[startRow - 1][startCol - 1].note = String(note || "");
        return range;
      },
      getNote: () => cells[startRow - 1][startCol - 1].note || "",
      setFontFamily: () => range,
      setFontSize: () => range,
      setFontColor: () => range,
      setFontColors: () => range,
      setFontWeight: () => range,
      setFontWeights: () => range,
      setFontLine: () => range,
      setHorizontalAlignment: () => range,
      setHorizontalAlignments: () => range,
      setVerticalAlignment: () => range,
      setVerticalAlignments: () => range,
      setWrap: () => range,
      setWraps: () => range,
      setBorder: () => range,
      setRichTextValue: (rt) => {
        const txt = rt && typeof rt.getText === "function" ? rt.getText() : String(rt || "");
        cells[startRow - 1][startCol - 1].value = txt;
        return range;
      },
    };
    return range;
  }

  const sheet = {
    getName: () => sheetName,
    setName: (nextName) => {
      const prev = sheetName;
      sheetName = String(nextName);
      book._renameSheet(prev, sheetName, sheet);
      return sheet;
    },
    getSheetId: () => sheetId,
    getMaxRows: () => cells.length,
    getMaxColumns: () => colMeta.length,
    getLastRow,
    getLastColumn,
    getDataRange: () => makeRange(1, 1, Math.max(1, getLastRow()), Math.max(1, getLastColumn())),
    getRange: (rowOrA1, col, numRows, numCols) => {
      if (typeof rowOrA1 === "string") {
        const p = parseA1Notation(rowOrA1);
        return makeRange(p.row, p.col, p.numRows, p.numCols);
      }
      return makeRange(rowOrA1, col, numRows || 1, numCols || 1);
    },
    getFrozenRows: () => frozenRows,
    setFrozenRows: (n) => {
      if (n < 0 || n > cells.length) throw new Error(`Invalid frozenRows ${n} on ${sheetName}`);
      frozenRows = n;
      return sheet;
    },
    getFrozenColumns: () => frozenCols,
    setFrozenColumns: (n) => {
      if (n < 0 || n > colMeta.length) throw new Error(`Invalid frozenCols ${n} on ${sheetName}`);
      frozenCols = n;
      return sheet;
    },
    deleteColumn: (colPosition) => sheet.deleteColumns(colPosition, 1),
    deleteColumns: (colPosition, howMany) => {
      const count = howMany == null ? 1 : howMany;
      if (colPosition < 1 || count < 1 || colPosition + count - 1 > colMeta.length) {
        throw new Error(`deleteColumns out of bounds (${colPosition}, ${count}) max=${colMeta.length}`);
      }
      if (colMeta.length - count < 1) {
        throw new Error("Cannot delete all columns in a sheet.");
      }
      for (let c = colPosition - 1; c < colPosition - 1 + count; c++) {
        if (colMeta[c].formBound) {
          throw new Error(`Cannot delete column ${c + 1} because it is linked to a Google Form.`);
        }
      }
      colMeta.splice(colPosition - 1, count);
      for (let r = 0; r < cells.length; r++) {
        cells[r].splice(colPosition - 1, count);
      }
      if (frozenCols >= colPosition) {
        frozenCols = Math.max(0, frozenCols - count);
      }
      return sheet;
    },
    insertColumnsAfter: (afterPosition, howMany) => {
      const count = howMany == null ? 1 : howMany;
      if (afterPosition < 1 || afterPosition > colMeta.length || count < 1) {
        throw new Error(`insertColumnsAfter out of bounds (${afterPosition}, ${count})`);
      }
      const addedMeta = Array.from({ length: count }, () => ({ formBound: false, hidden: false, width: 120 }));
      colMeta.splice(afterPosition, 0, ...addedMeta);
      for (let r = 0; r < cells.length; r++) {
        const addedCells = Array.from({ length: count }, blankCell);
        cells[r].splice(afterPosition, 0, ...addedCells);
      }
      return sheet;
    },
    deleteRow: (rowPosition) => sheet.deleteRows(rowPosition, 1),
    deleteRows: (rowPosition, howMany) => {
      const count = howMany == null ? 1 : howMany;
      if (rowPosition < 1 || count < 1 || rowPosition + count - 1 > cells.length) {
        throw new Error(`deleteRows out of bounds (${rowPosition}, ${count}) max=${cells.length}`);
      }
      const endRow = rowPosition + count - 1;
      // GAS throws if deleting rows would leave zero non-frozen rows (or delete all rows)
      if (cells.length - count <= frozenRows) {
        throw new Error("Cannot delete all non-frozen rows in a sheet.");
      }
      if (rowPosition <= frozenRows && endRow > frozenRows) {
        throw new Error("Cannot delete across frozen row boundary.");
      }
      rowMeta.splice(rowPosition - 1, count);
      cells.splice(rowPosition - 1, count);
      if (rowPosition <= frozenRows) {
        frozenRows = Math.max(0, frozenRows - count);
      }
      return sheet;
    },
    insertRowsAfter: (afterPosition, howMany) => {
      const count = howMany == null ? 1 : howMany;
      if (afterPosition < 1 || afterPosition > cells.length || count < 1) {
        throw new Error(`insertRowsAfter out of bounds (${afterPosition}, ${count})`);
      }
      const addedMeta = Array.from({ length: count }, () => ({ hidden: false, height: 24 }));
      const addedRows = Array.from({ length: count }, () => Array.from({ length: colMeta.length }, blankCell));
      rowMeta.splice(afterPosition, 0, ...addedMeta);
      cells.splice(afterPosition, 0, ...addedRows);
      return sheet;
    },
    hideColumns: (columnIndex, numColumns = 1) => {
      if (columnIndex < 1 || numColumns < 1 || columnIndex + numColumns - 1 > colMeta.length) {
        throw new Error(`hideColumns out of bounds (${columnIndex}, ${numColumns}) max=${colMeta.length}`);
      }
      for (let c = columnIndex - 1; c < columnIndex - 1 + numColumns; c++) {
        colMeta[c].hidden = true;
      }
      return sheet;
    },
    showColumns: (columnIndex, numColumns = 1) => {
      if (columnIndex < 1 || numColumns < 1 || columnIndex + numColumns - 1 > colMeta.length) {
        throw new Error(`showColumns out of bounds (${columnIndex}, ${numColumns}) max=${colMeta.length}`);
      }
      for (let c = columnIndex - 1; c < columnIndex - 1 + numColumns; c++) {
        colMeta[c].hidden = false;
      }
      return sheet;
    },
    hideRows: (rowIndex, numRows = 1) => {
      if (rowIndex < 1 || numRows < 1 || rowIndex + numRows - 1 > rowMeta.length) {
        throw new Error(`hideRows out of bounds (${rowIndex}, ${numRows}) max=${rowMeta.length}`);
      }
      for (let r = rowIndex - 1; r < rowIndex - 1 + numRows; r++) {
        rowMeta[r].hidden = true;
      }
      return sheet;
    },
    showRows: (rowIndex, numRows = 1) => {
      if (rowIndex < 1 || numRows < 1 || rowIndex + numRows - 1 > rowMeta.length) {
        throw new Error(`showRows out of bounds (${rowIndex}, ${numRows}) max=${rowMeta.length}`);
      }
      for (let r = rowIndex - 1; r < rowIndex - 1 + numRows; r++) {
        rowMeta[r].hidden = false;
      }
      return sheet;
    },
    isColumnHiddenByUser: (colIndex) => Boolean(colMeta[colIndex - 1] && colMeta[colIndex - 1].hidden),
    isRowHiddenByUser: (rowIndex) => Boolean(rowMeta[rowIndex - 1] && rowMeta[rowIndex - 1].hidden),
    _getHiddenColumnIndices: () => colMeta.map((m, i) => (m.hidden ? i + 1 : 0)).filter(Boolean),
    _getHiddenRowIndices: () => rowMeta.map((m, i) => (m.hidden ? i + 1 : 0)).filter(Boolean),
    _isColFormBound: (colIndex) => Boolean(colMeta[colIndex - 1] && colMeta[colIndex - 1].formBound),
    copyTo: (targetSpreadsheet) => {
      let copyName = "Copy of " + sheetName;
      let idx = 2;
      while (targetSpreadsheet.getSheetByName(copyName)) {
        copyName = `Copy of ${sheetName} (${idx++})`;
      }
      const gridCopy = cells.map((row) => row.map((c) => (c.formula ? c.formula : cloneCellValue(c.value))));
      const copy = targetSpreadsheet._addRawSheet(copyName, gridCopy, {
        maxRows: cells.length,
        maxCols: colMeta.length,
        frozenRows,
        frozenCols,
        formUrl,
        formBoundCols: colMeta.map((m, i) => (m.formBound ? i + 1 : 0)).filter(Boolean),
        hiddenCols: colMeta.map((m, i) => (m.hidden ? i + 1 : 0)).filter(Boolean),
        hiddenRows: rowMeta.map((m, i) => (m.hidden ? i + 1 : 0)).filter(Boolean),
      });
      return copy;
    },
    hideSheet: () => {
      isHiddenSheet = true;
      return sheet;
    },
    showSheet: () => {
      isHiddenSheet = false;
      return sheet;
    },
    isSheetHidden: () => isHiddenSheet,
    clear: () => {
      merges = [];
      for (let r = 0; r < cells.length; r++) {
        for (let c = 0; c < colMeta.length; c++) cells[r][c] = blankCell();
      }
      return sheet;
    },
    clearContents: () => {
      for (let r = 0; r < cells.length; r++) {
        for (let c = 0; c < colMeta.length; c++) {
          cells[r][c].value = "";
          cells[r][c].formula = "";
        }
      }
      return sheet;
    },
    clearFormats: () => sheet,
    setHiddenGridlines: () => sheet,
    setTabColor: () => sheet,
    setRowHeight: (r, h) => {
      if (rowMeta[r - 1]) rowMeta[r - 1].height = h;
      return sheet;
    },
    setRowHeights: (r, n, h) => {
      for (let i = r - 1; i < r - 1 + n; i++) if (rowMeta[i]) rowMeta[i].height = h;
      return sheet;
    },
    setColumnWidth: (c, w) => {
      if (colMeta[c - 1]) colMeta[c - 1].width = w;
      return sheet;
    },
    setColumnWidths: (c, n, w) => {
      for (let i = c - 1; i < c - 1 + n; i++) if (colMeta[i]) colMeta[i].width = w;
      return sheet;
    },
    getColumnWidth: (c) => (colMeta[c - 1] ? colMeta[c - 1].width : 120),
    autoResizeColumns: () => sheet,
    setConditionalFormatRules: (rules) => {
      conditionalRules = Array.isArray(rules) ? rules.slice() : [];
      return sheet;
    },
    getConditionalFormatRules: () => conditionalRules.slice(),
    getCharts: () => charts.slice(),
    removeChart: (ch) => {
      charts = charts.filter((x) => x !== ch);
    },
    insertChart: (ch) => {
      charts.push(ch);
    },
    newChart: () => {
      const builder = {
        _type: null,
        setChartType: (t) => { builder._type = t; return builder; },
        addRange: () => builder,
        setOption: () => builder,
        setPosition: () => builder,
        build: () => ({ _type: builder._type }),
      };
      return builder;
    },
    getFormUrl: () => formUrl,
  };
  return sheet;
}

function createBookMock(id, name = "Book") {
  const sheets = new Map();
  let seq = 1;
  const toasts = [];
  const book = {
    _nextSheetId: () => seq++,
    _renameSheet: (oldName, newName, sheetObj) => {
      if (sheets.get(oldName) === sheetObj) sheets.delete(oldName);
      sheets.set(newName, sheetObj);
    },
    _addRawSheet: (sheetName, rows, opts) => {
      const s = createSheetMock(book, sheetName, rows, opts);
      sheets.set(sheetName, s);
      return s;
    },
    getId: () => id,
    getName: () => name,
    getSheets: () => [...sheets.values()],
    getSheetByName: (n) => sheets.get(n) || null,
    insertSheet: (n) => {
      const sheetName = n || "Sheet" + seq;
      return book._addRawSheet(sheetName, [[]], { maxRows: 10, maxCols: 10 });
    },
    deleteSheet: (sh) => {
      sheets.delete(sh.getName());
    },
    toast: (msg, title) => {
      toasts.push({ msg, title });
    },
    _getToasts: () => toasts.slice(),
  };
  return book;
}

function createGasSandbox(scriptPath, opts = {}) {
  const source = fs.readFileSync(scriptPath, "utf8");
  let nowMs = opts.initialNow ? new Date(opts.initialNow).getTime() : Date.now();
  const books = new Map(Object.entries(opts.books || {}));
  let activeBook = opts.activeBook || books.values().next().value || createBookMock("ACTIVE_BOOK", "Active");
  if (!books.has(activeBook.getId())) books.set(activeBook.getId(), activeBook);

  const scriptProps = new Map(Object.entries(opts.scriptProps || {}));
  const scriptCache = new Map();
  const logs = [];
  const triggers = [];

  function MockDate(...args) {
    if (!(this instanceof MockDate)) {
      return new Date(args.length ? args[0] : nowMs).toString();
    }
    if (args.length === 0) return new Date(nowMs);
    return new Date(...args);
  }
  MockDate.now = () => nowMs;
  MockDate.parse = Date.parse;
  MockDate.UTC = Date.UTC;
  MockDate.prototype = Date.prototype;

  function makeMenuChain() {
    const chain = {
      addItem: () => chain,
      addSeparator: () => chain,
      addSubMenu: () => chain,
      addToUi: () => {},
    };
    return chain;
  }

  const sandbox = {
    console: { log: (...a) => logs.push(a.join(" ")), warn: (...a) => logs.push(a.join(" ")), error: (...a) => logs.push(a.join(" ")) },
    Math,
    Date: MockDate,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    RegExp,
    Error,
    TypeError,
    JSON,
    Promise,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    Logger: { log: (m) => logs.push(String(m)) },
    Utilities: {
      formatDate: (d, tz, fmt) => formatGasDate(d, tz, fmt),
      DigestAlgorithm: { SHA_256: "SHA_256" },
      Charset: { UTF_8: "UTF_8" },
      computeDigest: () => Array(32).fill(0),
      getUuid: () => "00000000-0000-4000-8000-000000000001",
      base64Encode: (s) => Buffer.from(String(s), "utf8").toString("base64"),
      base64Decode: (s) => Buffer.from(String(s), "base64"),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (scriptProps.has(k) ? scriptProps.get(k) : null),
        setProperty: (k, v) => { scriptProps.set(k, String(v)); },
        setProperties: (obj) => { Object.keys(obj || {}).forEach((k) => scriptProps.set(k, String(obj[k]))); },
        deleteProperty: (k) => { scriptProps.delete(k); },
        getProperties: () => Object.fromEntries(scriptProps.entries()),
      }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (scriptCache.has(k) ? scriptCache.get(k) : null),
        put: (k, v) => { scriptCache.set(k, String(v)); },
        remove: (k) => { scriptCache.delete(k); },
        putAll: (obj) => { Object.keys(obj || {}).forEach((k) => scriptCache.set(k, String(obj[k]))); },
        getAll: (keys) => Object.fromEntries(keys.filter((k) => scriptCache.has(k)).map((k) => [k, scriptCache.get(k)])),
      }),
    },
    LockService: {
      getScriptLock: () => ({ tryLock: () => true, waitLock: () => {}, releaseLock: () => {}, hasLock: () => true }),
      getUserLock: () => ({ tryLock: () => true, waitLock: () => {}, releaseLock: () => {}, hasLock: () => true }),
    },
    SpreadsheetApp: {
      getActive: () => activeBook,
      getActiveSpreadsheet: () => activeBook,
      openById: (id) => {
        if (!books.has(id)) throw new Error("Spreadsheet not found: " + id);
        return books.get(id);
      },
      create: (title) => {
        const b = createBookMock("CREATED_" + (books.size + 1), title || "Created");
        b.insertSheet("Sheet1");
        books.set(b.getId(), b);
        return b;
      },
      flush: () => {},
      getUi: () => ({ createMenu: makeMenuChain, alert: () => {} }),
      BorderStyle: { SOLID_MEDIUM: "SOLID_MEDIUM", SOLID: "SOLID" },
      newRichTextValue: () => {
        let txt = "";
        const rt = {
          setText: (t) => { txt = String(t || ""); return rt; },
          setTextStyle: () => rt,
          build: () => ({ getText: () => txt }),
        };
        return rt;
      },
      newTextStyle: () => {
        const ts = { setBold: () => ts, setFontSize: () => ts, build: () => ({}) };
        return ts;
      },
      newDataValidation: () => {
        const dv = {
          requireValueInList: () => dv,
          setAllowInvalid: () => dv,
          build: () => ({ type: "LIST" }),
        };
        return dv;
      },
    },
    Charts: { ChartType: { COLUMN: "COLUMN", PIE: "PIE" } },
    Session: {
      getActiveUser: () => ({ getEmail: () => opts.userEmail || "trungdf555@gmail.com" }),
      getEffectiveUser: () => ({ getEmail: () => opts.userEmail || "trungdf555@gmail.com" }),
    },
    ScriptApp: {
      WeekDay: { SATURDAY: "SATURDAY" },
      getProjectTriggers: () => triggers.slice(),
      deleteTrigger: (t) => {
        const idx = triggers.indexOf(t);
        if (idx >= 0) triggers.splice(idx, 1);
      },
      newTrigger: (fn) => {
        const b = {
          timeBased: () => b,
          inTimezone: () => b,
          onWeekDay: () => b,
          atHour: () => b,
          nearMinute: () => b,
          everyMinutes: () => b,
          everyHours: () => b,
          at: () => b,
          create: () => {
            const t = { getHandlerFunction: () => fn };
            triggers.push(t);
            return t;
          },
        };
        return b;
      },
    },
    FormApp: {
      openByUrl: () => ({
        getTitle: () => "Đăng kí lịch Đồng Quê",
        isPublished: () => true,
        isAcceptingResponses: () => true,
        setAcceptingResponses: () => {},
      }),
    },
    HtmlService: {
      createHtmlOutputFromFile: () => ({ setTitle: function () { return this; } }),
    },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: path.basename(scriptPath) });

  return {
    sandbox,
    activeBook,
    books,
    scriptProps,
    logs,
    setNow: (dt) => {
      nowMs = new Date(dt).getTime();
    },
    fn: (name) => sandbox[name],
  };
}

// ============================================================================
// Seed Fixtures
// ============================================================================

function makeWeekHeaders(mondayIso) {
  const mon = new Date(mondayIso + "T00:00:00Z");
  const names = ["Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7", "Chủ Nhật"];
  return names.map((label, i) => {
    const d = new Date(mon.getTime() + i * 86400000);
    const dd = String(d.getUTCDate()).padStart(2, "0");
    const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
    return `Ca Làm Việc [${label} ${dd}/${mm}]`;
  });
}

function makeScheduleDateHeaders(mondayIso) {
  const mon = new Date(mondayIso + "T00:00:00Z");
  const names = ["Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7", "CN"];
  return names.map((label, i) => {
    const d = new Date(mon.getTime() + i * 86400000);
    const dd = String(d.getUTCDate()).padStart(2, "0");
    const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
    const yyyy = d.getUTCFullYear();
    return `${label} ${dd}/${mm}/${yyyy}`;
  });
}

function seedBranchBook(bookId, name, regGrid, regOpts = {}, extra = {}) {
  const book = createBookMock(bookId, name);
  const staffRows = extra.staffRows || [
    ["Mã NV", "ID chấm công", "Họ tên", "Level", "Chức vụ", "SĐT", "Email", "Ca mặc định", "Loại", "Trạng thái", "Ngân hàng", "STK", "Lương cơ bản", "Phụ cấp", "Chuyên cần", "BHXH", "Lương giữ", "Giờ công chuẩn"],
    ["NV001", "101", "Nguyễn Văn An", "PT", "Phục vụ PT", "0901", "", "C1", "Giờ", "Đang làm", "", "", 25000, 0, 0, 0, 0, 0],
    ["NV002", "102", "Trần Thị Bình", "PT", "Thu ngân PT", "0902", "", "C2", "Giờ", "Đang làm", "", "", 26000, 0, 0, 0, 0, 0],
    ["NV003", "103", "Lê Văn Cường", "FT", "Bếp", "0903", "", "C1", "Tháng", "Đang làm", "", "", 8000000, 500000, 0, 0, 0, 260],
  ];
  book._addRawSheet("02_HoSoNhanVien", staffRows);
  book._addRawSheet("08_DanhMuc", [
    ["Chức vụ", "Mô tả", "Team", "Ca mặc định"],
    ["Phục vụ PT", "", "Ngoài", "C1"],
    ["Thu ngân PT", "", "Ngoài", "C2"],
    ["Bếp", "", "Trong", "C1"],
  ]);
  book._addRawSheet("09_CauHinhLuong", [
    ["Mã ca", "Tên ca", "Giờ vào", "Giờ ra"],
    ["C1", "Ca sáng", "08:00", "17:00"],
    ["C2", "Ca chiều", "14:00", "23:00"],
    ["C3", "Ca tối", "17:00", "23:00"],
    ["OFF", "Nghỉ", "", ""],
  ]);
  book._addRawSheet("03_DangKyLich", extra.dkRows || [
    ["Timestamp", "Mã NV", "Họ tên", "Chức vụ", "Ngày", "Ca đăng ký", "Trạng thái", "Tuần"],
  ]);
  const lichWeekMon = extra.lichWeekMon || "2026-12-14";
  book._addRawSheet("04_LichLam", extra.lichRows || [
    ["", "", "", "", "", "", "", "", "", ""],
    ["Mã NV", "Họ tên", "Chức vụ", ...makeScheduleDateHeaders(lichWeekMon)],
    ["NV001", "Nguyễn Văn An", "Phục vụ PT", "08:00 - 17:00", "08:00 - 17:00", "08:00 - 17:00", "08:00 - 17:00", "08:00 - 17:00", "08:00 - 17:00", "OFF"],
    ["NV002", "Trần Thị Bình", "Thu ngân PT", "14:00 - 23:00", "14:00 - 23:00", "14:00 - 23:00", "14:00 - 23:00", "14:00 - 23:00", "14:00 - 23:00", "OFF"],
    ["NV003", "Lê Văn Cường", "Bếp", "08:00 - 17:00", "08:00 - 17:00", "08:00 - 17:00", "08:00 - 17:00", "08:00 - 17:00", "08:00 - 17:00", "OFF"],
  ]);
  book._addRawSheet("12_COGS_TongHop", [
    ["COGS"],
    ["Note"],
    ["Ngày", "Thứ", "Doanh thu (nhập)", "COGS Trong", "COGS Ngoài", "Tổng COGS", "COGS %", "Target", "Mức Target", "Chênh lệch", "Tuần"],
  ]);
  book._addRawSheet("10_TongHopCongThang", [["TỔNG HỢP CHẤM CÔNG THÁNG 12/2026"]]);
  book._addRawSheet("Chấm Công", [["ID", "Tên", "Thời gian"]]);
  const monthDaysHeader = Array.from({ length: 31 }, (_, i) => `Ngày ${i + 1}`);
  book._addRawSheet("Tổng Hợp Lịch Làm - 12/2026", [
    Array(8 + 31).fill(""),
    ["Mã NV", "Họ tên", "Chức vụ", "Lương cơ bản", "Phụ cấp", "Tổng lương", "Ngày làm", "Lương/ngày", ...monthDaysHeader],
    ["NV001", "Nguyễn Văn An", "Phục vụ PT", 25000, 0, "", "", 0, ...Array(31).fill("")],
    ["NV002", "Trần Thị Bình", "Thu ngân PT", 26000, 0, "", "", 0, ...Array(31).fill("")],
    ["NV003", "Lê Văn Cường", "Bếp", 8000000, 500000, "", "", 0, ...Array(31).fill("")],
  ]);
  book._addRawSheet("01_Dashboard", [["DASHBOARD QUẢN LÝ NHÂN SỰ & COGS"]], { maxRows: 75, maxCols: 38 });
  const regSheet = book._addRawSheet("Đăng kí lịch", regGrid, regOpts);
  return { book, regSheet };
}

/**
 * Reproduces the screenshot state of "Quản lý NV-COTS NVK" -> "Đăng kí lịch" on Sat 2026-12-19:
 *   - A-C: metadata
 *   - D-J (cols 4..10): 14/12–20/12 (old week) with rows 2–13 populated
 *   - K-AL (cols 11..38): 28 hidden columns from 4 prior weeks
 *   - AM-AS (cols 39..45): 21/12–27/12 (current registration week) with rows 6 and 14–24 populated
 *     (and matching stale duplicated values in D-J for rows 6, 14–24).
 */
function buildScreenshotFixtureGrid() {
  const hiddenPriorHeaders = [
    ...makeWeekHeaders("2026-11-16"),
    ...makeWeekHeaders("2026-11-23"),
    ...makeWeekHeaders("2026-11-30"),
    ...makeWeekHeaders("2026-12-07"),
  ];
  const header = [
    "Dấu thời gian",
    "Họ Và Tên",
    "Chức vụ",
    ...makeWeekHeaders("2026-12-14"), // D-J (cols 4..10)
    ...hiddenPriorHeaders,            // K-AL (cols 11..38)
    ...makeWeekHeaders("2026-12-21"), // AM-AS (cols 39..45)
  ];
  const blankHidden = Array(28).fill("");
  const blank7 = Array(7).fill("");
  const oldShifts = ["C1", "C1", "C1", "C1", "C1", "C1", "OFF"];
  const newShiftsAn = ["C1", "C2", "C1", "C2", "C1", "C2", "OFF"];
  const newShiftsBinh = ["C2", "C2", "C2", "C2", "C2", "C2", "C1"];
  const newShiftsCuong = ["C1", "C1", "C1", "C1", "C1", "C1", "OFF"];

  const rows = [header];
  // Rows 2..24 (23 data rows)
  for (let r = 2; r <= 24; r++) {
    if (r === 6) {
      // Row 6: current-week submission duplicated in D-J and AM-AS
      rows.push([
        new Date("2026-12-16T10:15:00+07:00"),
        "Nguyễn Văn An",
        "Phục vụ PT",
        ...newShiftsAn,
        ...blankHidden,
        ...newShiftsAn,
      ]);
    } else if (r <= 13) {
      // Rows 2..5, 7..13: old-week submissions (<= 2026-12-12 22:00) in D-J, blank in AM-AS
      const day = 8 + (r % 5); // 2026-12-08..12
      rows.push([
        new Date(`2026-12-${String(day).padStart(2, "0")}T11:00:00+07:00`),
        r % 2 === 0 ? "Nguyễn Văn An" : "Trần Thị Bình",
        r % 2 === 0 ? "Phục vụ PT" : "Thu ngân PT",
        ...oldShifts,
        ...blankHidden,
        ...blank7,
      ]);
    } else {
      // Rows 14..24: current-week submissions (15/12–19/12) in AM-AS (and duplicated in D-J)
      const who = r % 3 === 0 ? ["Lê Văn Cường", "Bếp", newShiftsCuong] : r % 2 === 0 ? ["Nguyễn Văn An", "Phục vụ PT", newShiftsAn] : ["Trần Thị Bình", "Thu ngân PT", newShiftsBinh];
      const day = 15 + ((r - 14) % 5); // 15..19
      rows.push([
        new Date(`2026-12-${day}T14:${String(r).padStart(2, "0")}:00+07:00`),
        who[0],
        who[1],
        ...who[2],
        ...blankHidden,
        ...who[2],
      ]);
    }
  }
  return rows;
}

// ============================================================================
// Test Runner
// ============================================================================

let passed = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`  PASS  ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL  ${name}`);
    console.error(err && err.stack ? err.stack : err);
    process.exitCode = 1;
  }
}

console.log("=== ĐỒNG QUÊ Registration Rollover Acceptance & Regression Suite ===");

// ----------------------------------------------------------------------------
// Test Case 1: Screenshot Reproduction & Rollover Reset (NVK + 0-submission)
// ----------------------------------------------------------------------------
test("TC1a: Screenshot reproduction — xuLyLichTuanChot_ at Sat 22:01 finalizes 21/12 & resets Đăng kí lịch to empty 28/12–03/01", () => {
  const hiddenCols = Array.from({ length: 28 }, (_, i) => 11 + i); // K-AL (11..38)
  const { book, regSheet } = seedBranchBook(NVK_BOOK_ID, "Quản lý NV-COTS NVK", buildScreenshotFixtureGrid(), {
    hiddenCols,
    frozenRows: 1,
    formBoundCols: Array.from({ length: 7 }, (_, i) => 39 + i), // AM-AS active Form cols
  });
  const env = createGasSandbox(CAY_TRAM_MA_PATH, {
    initialNow: "2026-12-19T22:01:00+07:00",
    books: { [NVK_BOOK_ID]: book },
    activeBook: book,
  });

  const res = env.fn("xuLyLichTuanChot_")(new Date("2026-12-19T22:01:00+07:00"), false);
  assert.strictEqual(res.ok, true, "xuLyLichTuanChot_ must succeed: " + (res && res.message));

  // Verify 03_DangKyLich & 04_LichLam received 21/12–27/12 finalized schedule
  const dkVals = book.getSheetByName("03_DangKyLich").getDataRange().getValues();
  assert(dkVals.slice(1).some((r) => String(r[7]) === "WEEK|2026-12-21"), "03_DangKyLich must contain finalized WEEK|2026-12-21");

  const lichVals = book.getSheetByName("04_LichLam").getDataRange().getDisplayValues();
  assert(String(lichVals[1][3]).includes("21/12/2026"), "04_LichLam D2 must be 21/12/2026");
  assert(String(lichVals[1][9]).includes("27/12/2026"), "04_LichLam J2 must be 27/12/2026");

  // Verify Đăng kí lịch deleted D-AL (leaving 10 cols A-J), updated D1:J1 to 28/12–03/01, empty body, 0 hidden rows
  assert.strictEqual(regSheet.getLastColumn(), 10, "Đăng kí lịch must have exactly 10 columns (A-J)");
  assert.strictEqual(regSheet.getMaxColumns(), 10, "Old unlinked columns D-AL must be deleted leaving 10 columns");
  assert.deepStrictEqual(
    regSheet.getRange(1, 4, 1, 7).getValues()[0],
    makeWeekHeaders("2026-12-28"),
    "D1:J1 must be updated to 28/12–03/01",
  );
  assert.strictEqual(regSheet.getLastRow(), 1, "Đăng kí lịch must have getLastRow() === 1 after rollover");
  assert.deepStrictEqual(regSheet._getHiddenRowIndices(), [], "Đăng kí lịch must have 0 hidden rows");
  assert.deepStrictEqual(regSheet._getHiddenColumnIndices(), [], "Columns A-J must all be visible");

  // Verify datLaiDangKyLichTuanMoi also resets a dirty sheet cleanly at Sat 22:05
  const dirtyBook = seedBranchBook(NVK_BOOK_ID, "NVK Dirty", buildScreenshotFixtureGrid(), { hiddenCols });
  const envManual = createGasSandbox(CAY_TRAM_MA_PATH, {
    initialNow: "2026-12-19T22:05:00+07:00",
    books: { [NVK_BOOK_ID]: dirtyBook.book },
    activeBook: dirtyBook.book,
  });
  envManual.fn("datLaiDangKyLichTuanMoi")();
  assert.strictEqual(dirtyBook.regSheet.getLastRow(), 1, "datLaiDangKyLichTuanMoi must leave getLastRow() === 1");
  assert.strictEqual(dirtyBook.regSheet.getLastColumn(), 10, "datLaiDangKyLichTuanMoi must leave 10 columns A-J");
  assert.deepStrictEqual(dirtyBook.regSheet.getRange(1, 4, 1, 7).getValues()[0], makeWeekHeaders("2026-12-28"));
});

test("TC1b: 0-submission rollover week (imported.formRows === 0) still cleans up prior-week columns & data", () => {
  const hiddenCols = Array.from({ length: 28 }, (_, i) => 11 + i);
  const grid = [
    ["Dấu thời gian", "Họ Và Tên", "Chức vụ", ...makeWeekHeaders("2026-12-14"), ...Array(28).fill("Ca Làm Việc [Thứ 2 16/11]"), ...makeWeekHeaders("2026-12-21")],
    [new Date("2026-12-10T10:00:00+07:00"), "Nguyễn Văn An", "Phục vụ PT", ...Array(7).fill("C1"), ...Array(28).fill(""), ...Array(7).fill("")],
  ];
  const { book, regSheet } = seedBranchBook(NVK_BOOK_ID, "NVK Zero", grid, { hiddenCols, frozenRows: 1 });
  const env = createGasSandbox(CAY_TRAM_MA_PATH, {
    initialNow: "2026-12-19T22:01:00+07:00",
    books: { [NVK_BOOK_ID]: book },
    activeBook: book,
  });

  const res = env.fn("xuLyLichTuanChot_GiuCu_")(new Date("2026-12-19T22:01:00+07:00"), false);
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.unchanged, true, "0-submission rollover returns unchanged: true");
  assert.strictEqual(regSheet.getLastColumn(), 10, "Must still compact to 10 columns on 0-submission rollover");
  assert.strictEqual(regSheet.getLastRow(), 1, "Must clear old-week rows on 0-submission rollover");
  assert.deepStrictEqual(regSheet.getRange(1, 4, 1, 7).getValues()[0], makeWeekHeaders("2026-12-28"));
  assert.deepStrictEqual(regSheet._getHiddenRowIndices(), []);
});

// ----------------------------------------------------------------------------
// Test Case 2: Mid-Week Compaction & 14-day cuaSoCapNhatLichMoi_ Window Guard
// ----------------------------------------------------------------------------
test("TC2: Mid-week compaction at Sat 21:13 removes <=14/12 rows, keeps exact Tue 2026-12-15 00:00:00.000 boundary, and cleans K–AS", () => {
  const hiddenCols = Array.from({ length: 28 }, (_, i) => 11 + i);
  const grid = [
    [
      "Dấu thời gian", "Họ Và Tên", "Chức vụ",
      ...makeWeekHeaders("2026-12-14"),
      ...makeWeekHeaders("2026-11-16"), ...makeWeekHeaders("2026-11-23"), ...makeWeekHeaders("2026-11-30"), ...makeWeekHeaders("2026-12-07"),
      ...makeWeekHeaders("2026-12-21"),
    ],
    // Old week rows (<= 14/12) -> must be removed
    [new Date("2026-12-12T21:59:59+07:00"), "Nguyễn Văn An", "Phục vụ PT", "C1", "C1", "C1", "C1", "C1", "C1", "OFF", ...Array(28).fill(""), ...Array(7).fill("")],
    [new Date("2026-12-14T23:59:59+07:00"), "Trần Thị Bình", "Thu ngân PT", "C2", "C2", "C2", "C2", "C2", "C2", "OFF", ...Array(28).fill(""), ...Array(7).fill("")],
    // Exact Tue 2026-12-15 00:00:00.000 +07:00 boundary -> MUST be kept!
    [new Date("2026-12-15T00:00:00.000+07:00"), "Nguyễn Văn An", "Phục vụ PT", ...Array(7).fill(""), ...Array(28).fill(""), "C1", "C2", "C1", "C2", "C1", "C2", "OFF"],
    // Mid-week submission -> MUST be kept!
    [new Date("2026-12-19T21:00:00+07:00"), "Trần Thị Bình", "Thu ngân PT", ...Array(7).fill(""), ...Array(28).fill(""), "C2", "C2", "C2", "C2", "C2", "C2", "C1"],
  ];

  // 2a. Explicit cuaSoCapNhatLichMoi_ 14-day window passed to dongBoCotHienThiDangKyLich_
  const s1 = seedBranchBook(NVK_BOOK_ID, "NVK Midweek 1", grid, {
    hiddenCols,
    frozenRows: 1,
    formBoundCols: Array.from({ length: 7 }, (_, i) => 39 + i),
  });
  const nowSat2113 = new Date("2026-12-19T21:13:00+07:00");
  const env1 = createGasSandbox(CAY_TRAM_MA_PATH, {
    initialNow: nowSat2113,
    books: { [NVK_BOOK_ID]: s1.book },
    activeBook: s1.book,
  });
  const win14 = env1.fn("cuaSoCapNhatLichMoi_")(nowSat2113);
  const keptCount = env1.fn("dongBoCotHienThiDangKyLich_")(s1.regSheet, win14);
  assert.strictEqual(keptCount, 2, "Must keep exactly the 2 current-week rows including Tue 00:00:00.000 boundary");
  assert.strictEqual(s1.regSheet.getLastColumn(), 10, "Extra columns K-AS must be removed via D-AL deletion");
  assert.deepStrictEqual(s1.regSheet.getRange(1, 4, 1, 7).getValues()[0], makeWeekHeaders("2026-12-21"));
  const body1 = s1.regSheet.getDataRange().getValues().slice(1);
  assert.strictEqual(body1.length, 2, "Old rows <=14/12 must be discarded even with 14-day window");
  assert.strictEqual(body1[0][1], "Nguyễn Văn An", "Exact Tue 2026-12-15 00:00:00.000 row must be kept");
  assert.strictEqual(body1[0][3], "C1");
  assert.strictEqual(body1[0][4], "C2");
  assert.strictEqual(body1[1][1], "Trần Thị Bình");
  assert.strictEqual(body1[1][9], "C1");

  // 2b. suaDashboardVaDangKyLich() at Sat 21:13
  const s2 = seedBranchBook(NVK_BOOK_ID, "NVK Midweek 2", grid, { hiddenCols, frozenRows: 1 });
  const env2 = createGasSandbox(CAY_TRAM_MA_PATH, {
    initialNow: nowSat2113,
    books: { [NVK_BOOK_ID]: s2.book },
    activeBook: s2.book,
  });
  const res2 = env2.fn("suaDashboardVaDangKyLich")();
  assert.strictEqual(res2.ok, true);
  assert.strictEqual(res2.synced, 2);
  assert.strictEqual(s2.regSheet.getLastRow(), 3, "Header + 2 active rows");
  assert.strictEqual(s2.regSheet.getLastColumn(), 10);
  assert.deepStrictEqual(s2.regSheet.getRange(1, 4, 1, 7).getValues()[0], makeWeekHeaders("2026-12-21"));
});

// ----------------------------------------------------------------------------
// Test Case 3: Form-Bound Fallback, Ordering Guards, Year Boundary & LVT Parity
// ----------------------------------------------------------------------------
test("TC3a: Form-bound Case A (unlinked D–AL, Form-bound AM–AS) deletes D–AL so AM–AS shifts into D–J", () => {
  const hiddenCols = Array.from({ length: 28 }, (_, i) => 11 + i);
  const { book, regSheet } = seedBranchBook(NVK_BOOK_ID, "Case A", buildScreenshotFixtureGrid(), {
    hiddenCols,
    frozenRows: 1,
    formBoundCols: [39, 40, 41, 42, 43, 44, 45], // AM-AS only
  });
  const env = createGasSandbox(CAY_TRAM_MA_PATH, {
    initialNow: "2026-12-19T22:01:00+07:00",
    books: { [NVK_BOOK_ID]: book },
    activeBook: book,
  });
  env.fn("datLaiDangKyLichTuanMoi")();
  assert.strictEqual(regSheet.getMaxColumns(), 10, "D-AL deleted -> 10 columns remain");
  assert.strictEqual(regSheet._isColFormBound(4), true, "AM shifted into D must retain Form binding");
  assert.strictEqual(regSheet._isColFormBound(10), true, "AS shifted into J must retain Form binding");
  assert.deepStrictEqual(regSheet.getRange(1, 4, 1, 7).getValues()[0], makeWeekHeaders("2026-12-28"));
  assert.strictEqual(regSheet.getLastRow(), 1);
});

test("TC3b: Form-bound Case B (D–AS Form-bound) clears & hides K–AL (incl Row 1), clears body & hides AM–AS while preserving AM1:AS1", () => {
  const hiddenCols = Array.from({ length: 28 }, (_, i) => 11 + i);
  const allShiftCols = Array.from({ length: 42 }, (_, i) => 4 + i); // D..AS (cols 4..45) all Form-bound
  const { book, regSheet } = seedBranchBook(NVK_BOOK_ID, "Case B", buildScreenshotFixtureGrid(), {
    hiddenCols,
    frozenRows: 1,
    formBoundCols: allShiftCols,
  });
  const env = createGasSandbox(CAY_TRAM_MA_PATH, {
    initialNow: "2026-12-19T22:01:00+07:00",
    books: { [NVK_BOOK_ID]: book },
    activeBook: book,
  });

  env.fn("datLaiDangKyLichTuanMoi")();

  // Columns 1..10 visible with D1:J1 updated
  for (let c = 1; c <= 10; c++) {
    assert.strictEqual(regSheet.isColumnHiddenByUser(c), false, `Column ${c} must be visible`);
  }
  assert.deepStrictEqual(regSheet.getRange(1, 4, 1, 7).getValues()[0], makeWeekHeaders("2026-12-28"));

  // K..AL (11..38): Row 1 + body cleared & hidden
  const kAlHeaders = regSheet.getRange(1, 11, 1, 28).getValues()[0];
  assert(kAlHeaders.every((v) => v === ""), "Dead columns K1:AL1 must be cleared");
  for (let c = 11; c <= 38; c++) {
    assert.strictEqual(regSheet.isColumnHiddenByUser(c), true, `Dead column ${c} must be hidden`);
  }

  // AM..AS (39..45): Row 1 preserved, data rows cleared & hidden
  assert.deepStrictEqual(
    regSheet.getRange(1, 39, 1, 7).getValues()[0],
    makeWeekHeaders("2026-12-21"),
    "Rightmost active Form-bound headers AM1:AS1 must be preserved",
  );
  for (let c = 39; c <= 45; c++) {
    assert.strictEqual(regSheet.isColumnHiddenByUser(c), true, `Active undeletable Form col ${c} must be hidden`);
  }
  if (regSheet.getMaxRows() > 1) {
    const body = regSheet.getRange(2, 1, regSheet.getMaxRows() - 1, regSheet.getMaxColumns()).getValues();
    assert(body.every((r) => r.every((v) => v === "")), "All body rows across A..AS must be cleared on rollover");
  }
});

test("TC3c: Dec->Jan year-boundary (28/12–03/01), empty 1-row sheet, maxRows===2 frozen boundary, maxColumns<10, and LVT parity", () => {
  const { book } = seedBranchBook(NVK_BOOK_ID, "Year Boundary", [["Dấu thời gian", "Họ Và Tên", "Chức vụ"]]);
  const env = createGasSandbox(CAY_TRAM_MA_PATH, {
    initialNow: "2026-12-30T10:00:00+07:00",
    books: { [NVK_BOOK_ID]: book },
    activeBook: book,
  });

  // 1. Year boundary date resolution: 28/12..03/01 around Dec 2026 / Jan 2027
  const resolveDate = env.fn("giaiNgayHeaderCa_");
  const computeTarget = env.fn("tinhTuanDangKyTuMoc_");
  assert.strictEqual(typeof resolveDate, "function", "giaiNgayHeaderCa_ helper must exist");
  assert.strictEqual(typeof computeTarget, "function", "tinhTuanDangKyTuMoc_ helper must exist");

  const d28 = resolveDate("Ca Làm Việc [Thứ 2 28/12]", new Date("2027-01-02T10:00:00+07:00"));
  const d03 = resolveDate("Ca Làm Việc [Chủ Nhật 03/01]", new Date("2026-12-28T10:00:00+07:00"));
  assert.strictEqual(formatGasDate(d28, "Asia/Ho_Chi_Minh", "yyyy-MM-dd"), "2026-12-28", "28/12 near 2027-01-02 must resolve to 2026-12-28");
  assert.strictEqual(formatGasDate(d03, "Asia/Ho_Chi_Minh", "yyyy-MM-dd"), "2027-01-03", "03/01 near 2026-12-28 must resolve to 2027-01-03");

  const monFromDec27 = computeTarget(new Date("2026-12-27T10:00:00+07:00"), false, makeWeekHeaders("2026-12-28"));
  assert.strictEqual(formatGasDate(monFromDec27, "Asia/Ho_Chi_Minh", "yyyy-MM-dd"), "2026-12-28");

  // 2. Empty 1-row sheet (maxRows === 1) + maxColumns < 10 (8 cols) -> insertColumnsAfter before showColumns
  const tiny = seedBranchBook(NVK_BOOK_ID, "Tiny", [["Dấu thời gian", "Họ Và Tên", "Chức vụ", "Ca Làm Việc [Thứ 2 14/12]", "Ca Làm Việc [Thứ 3 15/12]", "Ca Làm Việc [Thứ 4 16/12]", "Ca Làm Việc [Thứ 5 17/12]", "Ca Làm Việc [Thứ 6 18/12]"]], {
    maxRows: 1,
    maxCols: 8,
    frozenRows: 1,
  });
  const envTiny = createGasSandbox(CAY_TRAM_MA_PATH, {
    initialNow: "2026-12-19T22:01:00+07:00",
    books: { [NVK_BOOK_ID]: tiny.book },
    activeBook: tiny.book,
  });
  envTiny.fn("datLaiDangKyLichTuanMoi")();
  assert.strictEqual(tiny.regSheet.getMaxColumns(), 10, "maxColumns < 10 must expand to 10 before showColumns");
  assert.deepStrictEqual(tiny.regSheet.getRange(1, 4, 1, 7).getValues()[0], makeWeekHeaders("2026-12-28"));

  // 3. maxRows === 2 frozen-row boundary: must NOT throw "Cannot delete all non-frozen rows"
  const twoRow = seedBranchBook(NVK_BOOK_ID, "TwoRow", [
    ["Dấu thời gian", "Họ Và Tên", "Chức vụ", ...makeWeekHeaders("2026-12-14")],
    [new Date("2026-12-10T10:00:00+07:00"), "Nguyễn Văn An", "Phục vụ PT", ...Array(7).fill("C1")],
  ], { maxRows: 2, maxCols: 10, frozenRows: 1 });
  const envTwo = createGasSandbox(CAY_TRAM_MA_PATH, {
    initialNow: "2026-12-19T22:01:00+07:00",
    books: { [NVK_BOOK_ID]: twoRow.book },
    activeBook: twoRow.book,
  });
  envTwo.fn("datLaiDangKyLichTuanMoi")();
  assert.strictEqual(twoRow.regSheet.getMaxRows(), 2, "Must leave non-frozen row intact when maxRows === 2");
  assert.strictEqual(twoRow.regSheet.getLastRow(), 1, "Row 2 must be cleared");

  // 4. sheet/LVT/Mã.js parity (rollover + mid-week compaction)
  const hiddenCols = Array.from({ length: 28 }, (_, i) => 11 + i);
  const lvtRoll = seedBranchBook(LVT_BOOK_ID, "Quản lý NV-COTS LVT", buildScreenshotFixtureGrid(), { hiddenCols, frozenRows: 1 });
  const envLvt = createGasSandbox(LVT_MA_PATH, {
    initialNow: "2026-12-19T22:01:00+07:00",
    books: { [LVT_BOOK_ID]: lvtRoll.book },
    activeBook: lvtRoll.book,
  });
  const lvtRes = envLvt.fn("xuLyLichTuanChot_")(new Date("2026-12-19T22:01:00+07:00"), false);
  assert.strictEqual(lvtRes.ok, true);
  assert.strictEqual(lvtRoll.regSheet.getLastColumn(), 10);
  assert.strictEqual(lvtRoll.regSheet.getLastRow(), 1);
  assert.deepStrictEqual(lvtRoll.regSheet.getRange(1, 4, 1, 7).getValues()[0], makeWeekHeaders("2026-12-28"));

  const lvtMid = seedBranchBook(LVT_BOOK_ID, "LVT Midweek", buildScreenshotFixtureGrid(), { hiddenCols, frozenRows: 1 });
  const envLvtMid = createGasSandbox(LVT_MA_PATH, {
    initialNow: "2026-12-19T21:13:00+07:00",
    books: { [LVT_BOOK_ID]: lvtMid.book },
    activeBook: lvtMid.book,
  });
  envLvtMid.fn("suaDashboardVaDangKyLich")();
  assert.strictEqual(lvtMid.regSheet.getLastColumn(), 10);
  assert.deepStrictEqual(lvtMid.regSheet.getRange(1, 4, 1, 7).getValues()[0], makeWeekHeaders("2026-12-21"));
  assert.strictEqual(lvtMid.regSheet.getLastRow(), 13, "1 header + 12 current-week rows (row 6 + rows 14..24)");
});

// ----------------------------------------------------------------------------
// Test Case 4: WEB Công Lương/Mã.js Safe Mode, Race Prevention & Compaction
// ----------------------------------------------------------------------------
function buildWebSyncBooks(regGrid, regOpts = {}, lichWeekMon = "2026-12-14", lichExtraOpts = {}) {
  const nvk = seedBranchBook(NVK_BOOK_ID, "Quản lý NV-COTS NVK", regGrid, regOpts, { lichWeekMon });
  if (lichExtraOpts.withFormulas) {
    nvk.book.getSheetByName("04_LichLam").getRange(3, 4).setFormula('="C1"');
  }
  const lvt = seedBranchBook(LVT_BOOK_ID, "Quản lý NV-COTS LVT", regGrid.map((r) => r.slice()), regOpts, { lichWeekMon });
  return { nvk, lvt };
}

test("TC4a: WEB Công Lương/Mã.js DQ_SHEETS_SAFE_MODE defaults to true and performs 0 writes", () => {
  const initialGrid = buildScreenshotFixtureGrid();
  const { nvk, lvt } = buildWebSyncBooks(initialGrid, {
    hiddenCols: Array.from({ length: 28 }, (_, i) => 11 + i),
    frozenRows: 1,
  });
  const env = createGasSandbox(WEB_MA_PATH, {
    initialNow: "2026-12-19T22:35:00+07:00",
    books: { [NVK_BOOK_ID]: nvk.book, [LVT_BOOK_ID]: lvt.book },
    activeBook: nvk.book,
    // DQ_SHEETS_SAFE_MODE omitted -> defaults to true
  });

  const safeRes = env.fn("dqSyncSchedule_")({ key: "NVK", id: NVK_BOOK_ID });
  assert.strictEqual(safeRes.safeMode, true);
  assert.strictEqual(safeRes.skippedWrite, true);
  assert.strictEqual(nvk.regSheet.getLastColumn(), 45, "Safe Mode must perform 0 writes on Đăng kí lịch");
  assert.strictEqual(nvk.regSheet.getLastRow(), 24, "Safe Mode must not clear rows");
});

test("TC4b: Sat 22:01–22:29 race prevention — syncs 04_LichLam to closedWeek first & does NOT prematurely wipe Đăng kí lịch", () => {
  const { nvk, lvt } = buildWebSyncBooks(buildScreenshotFixtureGrid(), {
    hiddenCols: Array.from({ length: 28 }, (_, i) => 11 + i),
    frozenRows: 1,
  }, "2026-12-14");

  const env = createGasSandbox(WEB_MA_PATH, {
    initialNow: "2026-12-19T22:10:00+07:00", // Sat 22:10 (inside 22:00–22:29 grace window)
    books: { [NVK_BOOK_ID]: nvk.book, [LVT_BOOK_ID]: lvt.book },
    activeBook: nvk.book,
    scriptProps: { DQ_SHEETS_SAFE_MODE: "false" },
  });

  const res = env.fn("dqSyncSchedule_")({ key: "NVK", id: NVK_BOOK_ID });
  assert.strictEqual(res.soDangKyDungTuan, 3, "Must sync the 3 employees for closed week 2026-12-21");

  const lichDates = nvk.book.getSheetByName("04_LichLam").getRange(2, 4, 1, 7).getDisplayValues()[0];
  assert(String(lichDates[0]).includes("21/12"), "04_LichLam must be rotated/synced to closedWeek 21/12 before compacting");

  // During 22:01–22:29 grace window, Đăng kí lịch keeps closed week's 12 rows compacted into A-J (NOT wiped empty yet!)
  assert.strictEqual(nvk.regSheet.getMaxColumns(), 10);
  assert.strictEqual(nvk.regSheet.getLastRow(), 13, "Must NOT prematurely wipe closed week submissions during Sat 22:01–22:29");
  assert.deepStrictEqual(nvk.regSheet.getRange(1, 4, 1, 7).getValues()[0], makeWeekHeaders("2026-12-21"));
});

test("TC4c: After grace window (Sat >= 22:30 / Sun), refuses wipe if 04_LichLam not on closedWeek, and resets to empty 28/12–03/01 once 04_LichLam matches", () => {
  // 1. 04_LichLam has formulas preventing rotation from 2026-12-14 -> refuses wipe
  const blocked = buildWebSyncBooks(buildScreenshotFixtureGrid(), {
    hiddenCols: Array.from({ length: 28 }, (_, i) => 11 + i),
    frozenRows: 1,
  }, "2026-12-14", { withFormulas: true });
  const envBlocked = createGasSandbox(WEB_MA_PATH, {
    initialNow: "2026-12-19T22:35:00+07:00",
    books: { [NVK_BOOK_ID]: blocked.nvk.book, [LVT_BOOK_ID]: blocked.lvt.book },
    activeBook: blocked.nvk.book,
    scriptProps: { DQ_SHEETS_SAFE_MODE: "false" },
  });
  assert.throws(
    () => envBlocked.fn("dqSyncSchedule_")({ key: "NVK", id: NVK_BOOK_ID }),
    /công thức|không xoay tuần/i,
  );
  assert.strictEqual(blocked.nvk.regSheet.getLastRow(), 24, "Must not wipe Đăng kí lịch when 04_LichLam fails to rotate to closedWeek");

  // 2. 04_LichLam is on closedWeek (2026-12-21) & Form-bound AM-AS -> resets to empty 28/12–03/01 & preserves AM1:AS1
  const allShiftCols = Array.from({ length: 42 }, (_, i) => 4 + i);
  const ready = buildWebSyncBooks(buildScreenshotFixtureGrid(), {
    hiddenCols: Array.from({ length: 28 }, (_, i) => 11 + i),
    frozenRows: 1,
    formBoundCols: allShiftCols,
  }, "2026-12-21");
  const envReady = createGasSandbox(WEB_MA_PATH, {
    initialNow: "2026-12-19T22:35:00+07:00",
    books: { [NVK_BOOK_ID]: ready.nvk.book, [LVT_BOOK_ID]: ready.lvt.book },
    activeBook: ready.nvk.book,
    scriptProps: { DQ_SHEETS_SAFE_MODE: "false" },
  });

  envReady.fn("dqSyncSchedule_")({ key: "NVK", id: NVK_BOOK_ID });
  const sh = ready.nvk.regSheet;
  assert.deepStrictEqual(sh.getRange(1, 4, 1, 7).getValues()[0], makeWeekHeaders("2026-12-28"), "D1:J1 must reset to 28/12–03/01");
  assert.strictEqual(sh.getLastRow(), 1, "Rollover reset must leave 0 data rows");
  assert.deepStrictEqual(sh.getRange(1, 39, 1, 7).getValues()[0], makeWeekHeaders("2026-12-21"), "Preserves AM1:AS1 if undeletable");
  assert(ready.nvk.book.getSheets().some((s) => s.getName().startsWith("__DangKyLuu_") && s.isSheetHidden()), "Must preserve hidden backup");
  const trailingBody = sh.getRange(2, 11, Math.max(1, sh.getMaxRows() - 1), sh.getMaxColumns() - 10).getValues();
  assert(trailingBody.every((r) => r.every((v) => v === "")), "Zero non-empty data in rows 2..maxRows of cols 11..lastCol");
});

test("TC4d: Mid-week compaction in WEB Công Lương/Mã.js compacts [w.start, w.end) into A–J without failing on stale old-week extra columns", () => {
  const grid = [
    ["Dấu thời gian", "Họ Và Tên", "Chức vụ", ...makeWeekHeaders("2026-12-14"), ...makeWeekHeaders("2026-12-21"), "Câu hỏi cũ"],
    // Stale old-week row with value in unknown extra column AT
    [new Date("2026-12-10T10:00:00+07:00"), "Nguyễn Văn An", "Phục vụ PT", ...Array(7).fill("C1"), ...Array(7).fill(""), "Dữ liệu tuần cũ"],
    // Current-week row with empty AT
    [new Date("2026-12-18T11:00:00+07:00"), "Nguyễn Văn An", "Phục vụ PT", ...Array(7).fill(""), "C1", "C2", "C1", "C2", "C1", "C2", "OFF", ""],
  ];
  const { nvk, lvt } = buildWebSyncBooks(grid, { frozenRows: 1 }, "2026-12-14");
  const env = createGasSandbox(WEB_MA_PATH, {
    initialNow: "2026-12-19T21:13:00+07:00",
    books: { [NVK_BOOK_ID]: nvk.book, [LVT_BOOK_ID]: lvt.book },
    activeBook: nvk.book,
    scriptProps: { DQ_SHEETS_SAFE_MODE: "false" },
  });

  const res = env.fn("dqSyncSchedule_")({ key: "NVK", id: NVK_BOOK_ID });
  assert.strictEqual(res.soDangKyDungTuan, 1);
  assert.strictEqual(nvk.regSheet.getMaxColumns(), 10, "Old shift cols + stale extra col AT must be deleted");
  assert.strictEqual(nvk.regSheet.getLastRow(), 2, "Only header + 1 current-week row kept");
  assert.deepStrictEqual(nvk.regSheet.getRange(1, 4, 1, 7).getValues()[0], makeWeekHeaders("2026-12-21"));
  assert.strictEqual(nvk.regSheet.getRange(2, 4).getValue(), "C1");
  assert.strictEqual(nvk.regSheet.getRange(2, 5).getValue(), "C2");
});

test("TC4e: Regression — already-reset empty 28/12–03/01 template is preserved with 0 __DangKyLuu_ backups at Sat 22:05, Sat 22:35 & Sun 10:00 (0-submission rollover)", () => {
  const emptyNextWeekGrid = [
    ["Dấu thời gian", "Họ Và Tên", "Chức vụ", ...makeWeekHeaders("2026-12-28")],
  ];

  // Bug 1: Sat 22:05 after xuLyLichTuanChot_ already reset Đăng kí lịch to empty 28/12–03/01
  const bug1 = buildWebSyncBooks(emptyNextWeekGrid, { frozenRows: 1 }, "2026-12-21");
  const envBug1 = createGasSandbox(WEB_MA_PATH, {
    initialNow: "2026-12-19T22:05:00+07:00",
    books: { [NVK_BOOK_ID]: bug1.nvk.book, [LVT_BOOK_ID]: bug1.lvt.book },
    activeBook: bug1.nvk.book,
    scriptProps: { DQ_SHEETS_SAFE_MODE: "false" },
  });
  envBug1.fn("dqSyncSchedule_")({ key: "NVK", id: NVK_BOOK_ID });
  assert.deepStrictEqual(bug1.nvk.regSheet.getRange(1, 4, 1, 7).getValues()[0], makeWeekHeaders("2026-12-28"), "Bug 1: Sat 22:05 must preserve 28/12–03/01");
  assert.strictEqual(bug1.nvk.regSheet.getLastRow(), 1, "Bug 1: must keep lastRow === 1");
  assert.strictEqual(bug1.nvk.book.getSheets().filter((s) => s.getName().startsWith("__DangKyLuu_")).length, 0, "Bug 1: 0 spurious __DangKyLuu_ backups");

  // Bug 2: 0-submission rollover week (04_LichLam still on 2026-12-14, Đăng kí lịch already reset to empty 28/12–03/01)
  for (const atIso of ["2026-12-19T22:35:00+07:00", "2026-12-20T10:00:00+07:00"]) {
    const bug2 = buildWebSyncBooks(emptyNextWeekGrid, { frozenRows: 1 }, "2026-12-14");
    const envBug2 = createGasSandbox(WEB_MA_PATH, {
      initialNow: atIso,
      books: { [NVK_BOOK_ID]: bug2.nvk.book, [LVT_BOOK_ID]: bug2.lvt.book },
      activeBook: bug2.nvk.book,
      scriptProps: { DQ_SHEETS_SAFE_MODE: "false" },
    });
    envBug2.fn("dqSyncSchedule_")({ key: "NVK", id: NVK_BOOK_ID });
    assert.deepStrictEqual(bug2.nvk.regSheet.getRange(1, 4, 1, 7).getValues()[0], makeWeekHeaders("2026-12-28"), `Bug 2 (${atIso}): must preserve 28/12–03/01`);
    assert.strictEqual(bug2.nvk.regSheet.getLastRow(), 1, `Bug 2 (${atIso}): must keep lastRow === 1`);
    assert.strictEqual(bug2.nvk.book.getSheets().filter((s) => s.getName().startsWith("__DangKyLuu_")).length, 0, `Bug 2 (${atIso}): 0 spurious __DangKyLuu_ backups`);
  }
});

test("TC3d: Regression — trailing blank unlinked columns (maxColumns=20, lastColumn=10) are deleted directly down to 10 cols", () => {
  const grid10 = [
    ["Dấu thời gian", "Họ Và Tên", "Chức vụ", ...makeWeekHeaders("2026-12-21")],
    [new Date("2026-12-18T10:00:00+07:00"), "Nguyễn Văn An", "Phục vụ PT", "C1", "C2", "C1", "C2", "C1", "C2", "OFF"],
  ];
  for (const [scriptPath, bookId, label] of [
    [CAY_TRAM_MA_PATH, NVK_BOOK_ID, "Cay Tram"],
    [LVT_MA_PATH, LVT_BOOK_ID, "LVT"],
  ]) {
    const { book, regSheet } = seedBranchBook(bookId, label, grid10, { maxCols: 20, frozenRows: 1 });
    assert.strictEqual(regSheet.getMaxColumns(), 20);
    assert.strictEqual(regSheet.getLastColumn(), 10);
    const env = createGasSandbox(scriptPath, {
      initialNow: "2026-12-19T21:13:00+07:00",
      books: { [bookId]: book },
      activeBook: book,
    });
    env.fn("donCotVaDuLieuDangKyLich_")(regSheet, { resetEmpty: false, referenceDate: new Date("2026-12-19T21:13:00+07:00") });
    assert.strictEqual(regSheet.getMaxColumns(), 10, `${label}: trailing blank cols 11..20 must be deleted so getMaxColumns() === 10`);
    assert.strictEqual(regSheet.getLastColumn(), 10);
    assert.strictEqual(regSheet.getLastRow(), 2);
  }
});

test("TC4: taoLichLam() (qua capNhatAnToan_/kiemTraGiuCu_) xóa cả dòng khỏi 04_LichLam khi NV bị xóa, xóa tên, hoặc Nghỉ trên 02_HoSoNhanVien", () => {
  for (const [scriptPath, bookId, label] of [
    [CAY_TRAM_MA_PATH, NVK_BOOK_ID, "Cay Tram"],
    [LVT_MA_PATH, LVT_BOOK_ID, "LVT"],
  ]) {
    const staffRows = [
      ["Mã NV", "ID chấm công", "Họ tên", "Level", "Chức vụ", "SĐT", "Email", "Ca mặc định", "Loại", "Trạng thái"],
      ["NV001", "101", "Nguyễn Văn An", "PT", "Phục vụ PT", "0901", "", "C1", "Giờ", "Đang làm"],
      ["NV002", "102", "Trần Thị Bình", "PT", "Thu ngân PT", "0902", "", "C2", "Giờ", "Đang làm"],
      // NV003 đã bị xóa hẳn khỏi sheet 02
      ["NV004", "104", "", "PT", "Phục vụ PT", "0904", "", "C1", "Giờ", "Đang làm"], // xóa tên nhưng còn mã
      ["NV005", "105", "Phạm Thị Em", "PT", "Phục vụ PT", "0905", "", "C1", "Giờ", "Nghỉ"],
    ];
    const lichRows = [
      ["LỊCH LÀM TUẦN", "", "", "", "", "", "", "", "", ""],
      ["Mã NV", "Họ tên", "Chức vụ", "Thứ 2 14/12/2026", "Thứ 3 15/12/2026", "Thứ 4 16/12/2026", "Thứ 5 17/12/2026", "Thứ 6 18/12/2026", "Thứ 7 19/12/2026", "Chủ Nhật 20/12/2026"],
      ["NV001", "Nguyễn Văn An", "Phục vụ PT", "08:00 - 17:00", "", "", "", "", "", ""],
      ["NV002", "Trần Thị Bình", "Thu ngân PT", "14:00 - 23:00", "", "", "", "", "", ""],
      ["NV003", "Lê Văn Cường", "Bếp", "08:00 - 17:00", "08:00 - 17:00", "", "", "", "", ""],
      ["NV004", "", "Phục vụ PT", "08:00 - 17:00", "", "", "", "", "", ""],
      ["NV005", "Phạm Thị Em", "Phục vụ PT", "08:00 - 17:00", "", "", "", "", "", ""],
    ];
    const dkRows = [
      ["Timestamp", "Mã NV", "Họ tên", "Chức vụ", "Ngày", "Ca đăng ký", "Trạng thái", "Tuần"],
      [new Date("2026-12-12T10:00:00+07:00"), "NV001", "Nguyễn Văn An", "Phục vụ PT", new Date("2026-12-14T00:00:00+07:00"), "C2", "Đã duyệt", "WEEK|2026-12-14"],
      [new Date("2026-12-12T10:00:00+07:00"), "NV003", "Lê Văn Cường", "Bếp", new Date("2026-12-14T00:00:00+07:00"), "C1", "Đã duyệt", "WEEK|2026-12-14"],
      [new Date("2026-12-12T10:00:00+07:00"), "NV004", "", "Phục vụ PT", new Date("2026-12-14T00:00:00+07:00"), "C1", "Đã duyệt", "WEEK|2026-12-14"],
    ];
    const { book } = seedBranchBook(bookId, label, [["Dấu thời gian", "Họ Và Tên", "Chức vụ"]], {}, { staffRows, dkRows });
    const lichSheet = book.getSheetByName("04_LichLam");
    lichSheet.clear();
    lichSheet.getRange(1, 1, lichRows.length, lichRows[0].length).setValues(lichRows);

    const env = createGasSandbox(scriptPath, { initialNow: "2026-12-15T09:00:00+07:00", books: { [bookId]: book }, activeBook: book });
    // Gọi hàm công khai taoLichLam (qua capNhatAnToan_ & kiemTraGiuCu_) để xác minh không bị rollback
    const res = env.fn("taoLichLam")(false);
    assert.strictEqual(res.ok, true, `${label}: taoLichLam(false) phải thành công, không rollback`);
    const grid = lichSheet.getDataRange().getValues();
    const ids = grid.slice(2).map((r) => String(r[0] || "").trim()).filter(Boolean);
    assert.deepStrictEqual(ids, ["NV001", "NV002"], `${label}: chỉ còn nhân viên đang hoạt động có đủ tên trong 02`);
    const leftover = grid.slice(2).filter((r) => !String(r[0] || "").trim() && r.slice(1).some((v) => String(v || "").trim()));
    assert.strictEqual(leftover.length, 0, `${label}: không còn dòng tên trống mà vẫn có ca`);
    assert.strictEqual(grid[2][1], "Nguyễn Văn An");
    assert.strictEqual(grid[2][3], "08:00 - 17:00", `${label}: ca của NV001 vẫn được giữ`);
    assert.strictEqual(grid[3][3], "14:00 - 23:00", `${label}: ca của NV002 vẫn được giữ`);
  }
});

test("TC4f: Khi 03_DangKyLich trống, taoLichLam() vẫn dọn dòng NV không còn trên 02_HoSoNhanVien khỏi 04_LichLam (và giữ an toàn nếu 02 trống)", () => {
  for (const [scriptPath, bookId, label] of [
    [CAY_TRAM_MA_PATH, NVK_BOOK_ID, "Cay Tram"],
    [LVT_MA_PATH, LVT_BOOK_ID, "LVT"],
  ]) {
    const staffRows = [
      ["Mã NV", "ID chấm công", "Họ tên", "Level", "Chức vụ", "SĐT", "Email", "Ca mặc định", "Loại", "Trạng thái"],
      ["NV001", "101", "Nguyễn Văn An", "PT", "Phục vụ PT", "0901", "", "C1", "Giờ", "Đang làm"],
    ];
    const lichRows = [
      ["LỊCH LÀM TUẦN", "", "", "", "", "", "", "", "", ""],
      ["Mã NV", "Họ tên", "Chức vụ", "Thứ 2 14/12/2026", "Thứ 3 15/12/2026", "Thứ 4 16/12/2026", "Thứ 5 17/12/2026", "Thứ 6 18/12/2026", "Thứ 7 19/12/2026", "Chủ Nhật 20/12/2026"],
      ["NV001", "Nguyễn Văn An", "Phục vụ PT", "08:00 - 17:00", "", "", "", "", "", ""],
      ["NV003", "Lê Văn Cường", "Bếp", "08:00 - 17:00", "14:00 - 23:00", "", "", "", "", ""],
      ["", "", "", "08:00 - 17:00", "", "", "", "", "", ""],
    ];
    const { book } = seedBranchBook(bookId, label, [["Dấu thời gian", "Họ Và Tên", "Chức vụ"]], {}, {
      staffRows,
      dkRows: [["Timestamp", "Mã NV", "Họ tên", "Chức vụ", "Ngày", "Ca đăng ký", "Trạng thái", "Tuần"]],
    });
    const lichSheet = book.getSheetByName("04_LichLam");
    lichSheet.clear();
    lichSheet.getRange(1, 1, lichRows.length, lichRows[0].length).setValues(lichRows);

    const env = createGasSandbox(scriptPath, { initialNow: "2026-12-15T09:00:00+07:00", books: { [bookId]: book }, activeBook: book });
    env.fn("taoLichLam")(false);
    const grid = lichSheet.getDataRange().getValues();
    const ids = grid.slice(2).map((r) => String(r[0] || "").trim()).filter(Boolean);
    assert.deepStrictEqual(ids, ["NV001"], `${label}: phải xóa NV003 và dòng mồ côi ngay cả khi 03_DangKyLich trống`);
    const leftover = grid.slice(2).filter((r) => !String(r[0] || "").trim() && r.slice(1).some((v) => String(v || "").trim()));
    assert.strictEqual(leftover.length, 0, `${label}: không còn dòng trống mã/tên mà còn ca`);

    // Safety guard: nếu 02_HoSoNhanVien trống hoàn toàn (0 NV hoạt động), không được xóa sạch 04_LichLam
    const hsSheet = book.getSheetByName("02_HoSoNhanVien");
    hsSheet.clear();
    hsSheet.getRange(1, 1, 1, 10).setValues([staffRows[0]]);
    env.fn("taoLichLam")(false);
    const afterEmptyStaff = lichSheet.getDataRange().getValues();
    assert.strictEqual(String(afterEmptyStaff[2][0]), "NV001", `${label}: không được xóa sạch 04_LichLam nếu 02 trống hoàn toàn`);
  }
});

test("TC4g: WEB Công Lương/Mã.js dqSyncSchedule_ xóa dòng NV không còn trên 02_HoSoNhanVien khỏi 04_LichLam (giữ an toàn Safe Mode & công thức)", () => {
  const regGrid = [
    ["Dấu thời gian", "Họ Và Tên", "Chức vụ", ...makeWeekHeaders("2026-12-21")],
    [new Date("2026-12-18T11:00:00+07:00"), "Nguyễn Văn An", "Phục vụ PT", "C1", "C2", "C1", "C2", "C1", "C2", "OFF"],
  ];
  const { nvk, lvt } = buildWebSyncBooks(regGrid, { frozenRows: 1 }, "2026-12-21");
  const staffSheet = nvk.book.getSheetByName("02_HoSoNhanVien");
  staffSheet.clear();
  staffSheet.getRange(1, 1, 4, 10).setValues([
    ["Mã NV", "ID chấm công", "Họ tên", "Level", "Chức vụ", "SĐT", "Email", "Ca mặc định", "Loại", "Trạng thái"],
    ["NV001", "101", "Nguyễn Văn An", "PT", "Phục vụ PT", "0901", "", "C1", "Giờ", "Đang làm"],
    ["NV004", "104", "", "PT", "Phục vụ PT", "0904", "", "C1", "Giờ", "Đang làm"], // xóa tên
    ["NV005", "105", "Phạm Thị Em", "PT", "Phục vụ PT", "0905", "", "C1", "Giờ", "Nghỉ"],
  ]);
  const lichSheet = nvk.book.getSheetByName("04_LichLam");
  lichSheet.clear();
  lichSheet.getRange(1, 1, 7, 10).setValues([
    ["LỊCH LÀM TUẦN", "", "", "", "", "", "", "", "", ""],
    ["Mã NV", "Họ tên", "Chức vụ", "Thứ 2 21/12/2026", "Thứ 3 22/12/2026", "Thứ 4 23/12/2026", "Thứ 5 24/12/2026", "Thứ 6 25/12/2026", "Thứ 7 26/12/2026", "Chủ Nhật 27/12/2026"],
    ["NV001", "Nguyễn Văn An", "Phục vụ PT", "C1", "", "", "", "", "", ""],
    ["NV003", "Lê Văn Cường", "Bếp", "C1", "C2", "", "", "", "", ""],
    ["NV004", "", "Phục vụ PT", "C1", "", "", "", "", "", ""],
    ["NV005", "Phạm Thị Em", "Phục vụ PT", "C2", "", "", "", "", "", ""],
    ["", "", "", "C1", "", "", "", "", "", ""],
  ]);

  const env = createGasSandbox(WEB_MA_PATH, {
    initialNow: "2026-12-19T21:13:00+07:00",
    books: { [NVK_BOOK_ID]: nvk.book, [LVT_BOOK_ID]: lvt.book },
    activeBook: nvk.book,
    scriptProps: { DQ_SHEETS_SAFE_MODE: "false" },
  });
  env.fn("dqSyncSchedule_")({ key: "NVK", id: NVK_BOOK_ID });

  const grid = lichSheet.getDataRange().getValues();
  const nonEmptyRows = grid.slice(2).filter((r) => r.some((v) => v !== "" && v != null));
  assert.strictEqual(nonEmptyRows.length, 1, "Chỉ còn đúng 1 dòng của NV001 trên 04_LichLam");
  assert.strictEqual(String(nonEmptyRows[0][0]), "NV001");
  assert.strictEqual(String(nonEmptyRows[0][3]), "C1");
});

test("TC4h: dqSyncSchedule_ vẫn xóa dòng mồ côi có công thức VLOOKUP ở cột B, giữ dòng NV đang hoạt động dù B trống, và nhận diện tiêu đề 02 ở dòng 2", () => {
  const regGrid = [
    ["Dấu thời gian", "Họ Và Tên", "Chức vụ", ...makeWeekHeaders("2026-12-21")],
    [new Date("2026-12-18T11:00:00+07:00"), "Nguyễn Văn An", "Phục vụ PT", "C1", "C2", "C1", "C2", "C1", "C2", "OFF"],
  ];
  const { nvk, lvt } = buildWebSyncBooks(regGrid, { frozenRows: 1 }, "2026-12-21");
  const staffSheet = nvk.book.getSheetByName("02_HoSoNhanVien");
  staffSheet.clear();
  staffSheet.getRange(1, 1, 5, 11).setValues([
    ["HỒ SƠ NHÂN VIÊN", "", "", "", "", "", "", "", "", "", ""],
    ["Mã NV", "ID chấm công", "Họ tên", "Level", "Chức vụ", "SĐT", "Email", "Ca mặc định", "Loại", "Ghi chú", "Trạng thái"],
    ["NV001", "101", "Nguyễn Văn An", "PT", "Phục vụ PT", "0901", "", "C1", "Giờ", "", "Đang làm"],
    ["NV002", "102", "Trần Thị Bình", "PT", "Thu ngân PT", "0902", "", "C2", "Giờ", "", "Đang làm"],
    ["NV005", "105", "Phạm Thị Em", "PT", "Phục vụ PT", "0905", "", "C1", "Giờ", "", "Nghỉ"],
  ]);
  const lichSheet = nvk.book.getSheetByName("04_LichLam");
  lichSheet.clear();
  lichSheet.getRange(1, 1, 7, 10).setValues([
    ["LỊCH LÀM TUẦN", "", "", "", "", "", "", "", "", ""],
    ["Mã NV", "Họ tên", "Chức vụ", "Thứ 2 21/12/2026", "Thứ 3 22/12/2026", "Thứ 4 23/12/2026", "Thứ 5 24/12/2026", "Thứ 6 25/12/2026", "Thứ 7 26/12/2026", "Chủ Nhật 27/12/2026"],
    ["NV001", "Nguyễn Văn An", "Phục vụ PT", "C1", "", "", "", "", "", ""],
    ["NV002", "", "Thu ngân PT", "C2", "", "", "", "", "", ""], // NV đang hoạt động nhưng bị xóa nhầm ô tên trên 04
    ["NV003", "", "Bếp", "C1", "C2", "", "", "", "", ""], // NV đã xóa khỏi 02, cột B là công thức VLOOKUP
    ["NV005", "Phạm Thị Em", "Phục vụ PT", "C2", "", "", "", "", "", ""], // NV Nghỉ (cột Trạng thái ở cột 11, header dòng 2)
    ["NV006", "NV công thức ca", "Bếp", "C1", "", "", "", "", "", ""], // Cột ca D có công thức -> phải giữ an toàn
  ]);
  lichSheet.getRange(5, 2).setFormula('=IFERROR(VLOOKUP(A5,\'02_HoSoNhanVien\'!A:C,3,FALSE),"")');
  lichSheet.getRange(7, 4).setFormula('=INDEX(D3:D3,1)');

  const env = createGasSandbox(WEB_MA_PATH, {
    initialNow: "2026-12-19T21:13:00+07:00",
    books: { [NVK_BOOK_ID]: nvk.book, [LVT_BOOK_ID]: lvt.book },
    activeBook: nvk.book,
    scriptProps: { DQ_SHEETS_SAFE_MODE: "false" },
  });
  env.fn("dqSyncSchedule_")({ key: "NVK", id: NVK_BOOK_ID });

  const ids = lichSheet.getDataRange().getValues().slice(2)
    .filter((r) => r.some((v) => v !== "" && v != null))
    .map((r) => String(r[0] || "").trim());
  assert.deepStrictEqual(ids, ["NV001", "NV002", "NV006"], "Phải xóa NV003 (VLOOKUP cột B) và NV005 (Nghỉ ở cột 11), giữ NV001, NV002 (đang làm), và NV006 (có công thức ở cột ca D)");
});

test("TC4i: taoLichLam() dọn mồ côi khi 03_DangKyLich có ngày lỗi, và capNhatHeThong() end-to-end không rollback khi xóa NV khỏi 02", () => {
  for (const [scriptPath, bookId, label] of [
    [CAY_TRAM_MA_PATH, NVK_BOOK_ID, "Cay Tram"],
    [LVT_MA_PATH, LVT_BOOK_ID, "LVT"],
  ]) {
    // Part 1: 03_DangKyLich has rows with invalid/blank date -> still prunes deleted NV003 from 04_LichLam
    {
      const staffRows = [
        ["Mã NV", "ID chấm công", "Họ tên", "Level", "Chức vụ", "SĐT", "Email", "Ca mặc định", "Loại", "Trạng thái"],
        ["NV001", "101", "Nguyễn Văn An", "PT", "Phục vụ PT", "0901", "", "C1", "Giờ", "Đang làm"],
      ];
      const lichRows = [
        ["LỊCH LÀM TUẦN", "", "", "", "", "", "", "", "", ""],
        ["Mã NV", "Họ tên", "Chức vụ", "Thứ 2 14/12/2026", "Thứ 3 15/12/2026", "Thứ 4 16/12/2026", "Thứ 5 17/12/2026", "Thứ 6 18/12/2026", "Thứ 7 19/12/2026", "Chủ Nhật 20/12/2026"],
        ["NV001", "Nguyễn Văn An", "Phục vụ PT", "08:00 - 17:00", "", "", "", "", "", ""],
        ["NV003", "Lê Văn Cường", "Bếp", "08:00 - 17:00", "", "", "", "", "", ""],
      ];
      const dkRows = [
        ["Timestamp", "Mã NV", "Họ tên", "Chức vụ", "Ngày", "Ca đăng ký", "Trạng thái", "Tuần"],
        [new Date("2026-12-12T10:00:00+07:00"), "NV001", "Nguyễn Văn An", "Phục vụ PT", "", "C1", "Đã duyệt", "WEEK|2026-12-14"],
      ];
      const { book } = seedBranchBook(bookId, label, [["Dấu thời gian", "Họ Và Tên", "Chức vụ"]], {}, { staffRows, dkRows });
      const lichSheet = book.getSheetByName("04_LichLam");
      lichSheet.clear();
      lichSheet.getRange(1, 1, lichRows.length, lichRows[0].length).setValues(lichRows);
      const env = createGasSandbox(scriptPath, { initialNow: "2026-12-15T09:00:00+07:00", books: { [bookId]: book }, activeBook: book });
      env.fn("taoLichLam")(false);
      const ids = lichSheet.getDataRange().getValues().slice(2).map((r) => String(r[0] || "").trim()).filter(Boolean);
      assert.deepStrictEqual(ids, ["NV001"], `${label}: vẫn phải xóa NV003 khi 03_DangKyLich có ngày trống/lỗi`);
    }

    // Part 2: capNhatHeThong() end-to-end across 2 runs (before & after deleting NV003 from 02_HoSoNhanVien)
    {
      const staffBefore = [
        ["Mã NV", "ID chấm công", "Họ tên", "Level", "Chức vụ", "SĐT", "Email", "Ca mặc định", "Loại", "Trạng thái", "Ngân hàng", "STK", "Lương cơ bản", "Phụ cấp", "Chuyên cần", "BHXH", "Lương giữ", "Giờ công chuẩn"],
        ["NV001", "101", "Nguyễn Văn An", "PT", "Phục vụ PT", "0901", "", "C1", "Giờ", "Đang làm", "", "", 25000, 0, 0, 0, 0, 0],
        ["NV003", "103", "Lê Văn Cường", "FT", "Bếp", "0903", "", "C1", "Tháng", "Đang làm", "", "", 8000000, 500000, 0, 0, 0, 260],
      ];
      const lichRows = [
        ["LỊCH LÀM TUẦN", "", "", "", "", "", "", "", "", ""],
        ["Mã NV", "Họ tên", "Chức vụ", "Thứ 2 14/12/2026", "Thứ 3 15/12/2026", "Thứ 4 16/12/2026", "Thứ 5 17/12/2026", "Thứ 6 18/12/2026", "Thứ 7 19/12/2026", "Chủ Nhật 20/12/2026"],
        ["NV001", "Nguyễn Văn An", "Phục vụ PT", "08:00 - 17:00", "", "", "", "", "", ""],
        ["NV003", "Lê Văn Cường", "Bếp", "08:00 - 17:00", "08:00 - 17:00", "", "", "", "", ""],
      ];
      const dkRows = [
        ["Timestamp", "Mã NV", "Họ tên", "Chức vụ", "Ngày", "Ca đăng ký", "Trạng thái", "Tuần"],
        ...[14, 15, 16, 17, 18, 19, 20].map((d) => [new Date("2026-12-12T10:00:00+07:00"), "NV001", "Nguyễn Văn An", "Phục vụ PT", new Date(`2026-12-${d}T00:00:00+07:00`), d === 14 ? "C1" : "OFF", "Đã duyệt", "WEEK|2026-12-14"]),
      ];
      const { book } = seedBranchBook(bookId, label, [["Dấu thời gian", "Họ Và Tên", "Chức vụ"]], {}, { staffRows: staffBefore, dkRows });
      const lichSheet = book.getSheetByName("04_LichLam");
      lichSheet.clear();
      lichSheet.getRange(1, 1, lichRows.length, lichRows[0].length).setValues(lichRows);
      const env = createGasSandbox(scriptPath, { initialNow: "2026-12-15T09:00:00+07:00", books: { [bookId]: book }, activeBook: book });
      env.fn("capNhatHeThong")();
      book.getSheetByName("02_HoSoNhanVien").deleteRow(3); // xóa NV003
      env.fn("capNhatHeThong")();
      const ids = lichSheet.getDataRange().getValues().slice(2).map((r) => String(r[0] || "").trim()).filter(Boolean);
      assert.deepStrictEqual(ids, ["NV001"], `${label}: capNhatHeThong() end-to-end phải xóa NV003 khỏi 04_LichLam mà không rollback`);
    }
  }
});

console.log(`\nSummary: ${passed} test group(s) passed.`);
if (process.exitCode) process.exit(process.exitCode);
