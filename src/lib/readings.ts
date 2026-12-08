// --- Leituras: datas, numeração corrida e importação de lista em texto ---
import type { Book } from '../types';
import { FIXED_SUBJECTS, RENAMED_SUBJECTS } from './subjects';
import { normalizeString } from './helpers';

export const MAX_TITLE = 200;
export const MAX_AUTHOR = 120;
export const MAX_PAGES = 20000;
// Mesmo limite das firestore.rules (books.size() <= 2000)
export const MAX_BOOKS = 2000;
// Nome renomeado vira o atual ("Bíblia" -> "Religião"); os demais ficam iguais
export const renameSubject = (subject: string): string =>
  RENAMED_SUBJECTS[subject] ?? subject;

// Encontra a disciplina oficial ignorando acentos/maiúsculas ("fisica" -> "Física").
// Aceita nomes renomeados ("biblia" -> "Religião"). '' = vazio, null = inválida.
export const matchSubject = (input: string): string | null => {
  const clean = normalizeString(input.trim());
  if (!clean) return '';
  const found = FIXED_SUBJECTS.find((s) => normalizeString(s) === clean);
  if (found) return found;
  const renamedFrom = Object.keys(RENAMED_SUBJECTS).find(
    (old) => normalizeString(old) === clean
  );
  return renamedFrom ? RENAMED_SUBJECTS[renamedFrom] : null;
};

export const newBookId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

const RE_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const RE_YEAR = /^\d{4}$/;
const RE_RANGE = /^(\d{4})-(\d{4})$/;
const RE_BR_DAY = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;

const pad = (n: number) => String(n).padStart(2, '0');

const isRealDay = (y: number, m: number, d: number) => {
  const date = new Date(y, m - 1, d);
  return (
    date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d
  );
};

// Converte um ano/período (cabeçalho da importação ou valor do campo Ano) para
// o formato salvo. Aceita "2016", "2007-2015", "± 2007–2015" e, por
// compatibilidade, datas "06/12/2026" e "2026-12-06".
// Retorna '' para vazio e null para inválido.
export const parseFinishedDateInput = (input: string): string | null => {
  const value = input
    .trim()
    .replace(/^±\s*/, '')
    .replace(/\s*[–—]\s*/g, '-')
    .replace(/(\d{4})\s+-\s+(\d{4})/, '$1-$2');
  if (!value) return '';
  if (RE_YEAR.test(value)) return value;
  const range = value.match(RE_RANGE);
  if (range) return range[1] <= range[2] ? value : null;
  const br = value.match(RE_BR_DAY);
  if (br) {
    const [d, m, y] = [Number(br[1]), Number(br[2]), Number(br[3])];
    return isRealDay(y, m, d) ? `${y}-${pad(m)}-${pad(d)}` : null;
  }
  const iso = value.match(RE_DAY);
  if (iso) {
    const [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
    return isRealDay(y, m, d) ? value : null;
  }
  return null;
};

// Etiqueta exibida no item: o ano ("2016") ou o período ("2007–2015").
// Retorna null quando não há data.
export const yearTag = (key: string): string | null => {
  const day = key.match(RE_DAY);
  if (day) return day[1];
  if (RE_YEAR.test(key)) return key;
  const range = key.match(RE_RANGE);
  if (range) return `${range[1]}–${range[2]}`;
  return null;
};

// Chave de ordenação cronológica. Só o ano / período vem antes das datas
// exatas daquele ano; sem data vai para o fim.
const sortKey = (key: string): string => {
  if (RE_DAY.test(key)) return key;
  if (RE_YEAR.test(key)) return `${key}-00-00`;
  const range = key.match(RE_RANGE);
  if (range) return `${range[1]}-00-00`;
  return '9999-99-99';
};

// Ordem cronológica (mais antigo primeiro). A posição + 1 é o número corrido.
export const sortChronologically = (books: Book[]): Book[] =>
  [...books].sort((a, b) => {
    const byDate = sortKey(a.finishedDate).localeCompare(sortKey(b.finishedDate));
    if (byDate !== 0) return byDate;
    if (a.addedAt !== b.addedAt) return a.addedAt - b.addedAt;
    return a.id.localeCompare(b.id);
  });

export interface ParsedImport {
  books: Book[];
  skipped: string[];
}

// Lê uma lista em texto no formato:
//   ## **2016**
//   1. *Título*, Autor · 144
//   2. *Título*, Autor · 287 · Astronomia
// A disciplina é opcional; um 4º segmento, se houver, é ignorado.
// Cabeçalhos (#) definem a data dos itens seguintes ("2016", "± 2007-2015").
// Linhas "---" e vazias são ignoradas; linhas não reconhecidas vão em skipped.
export const parseReadingListText = (
  text: string,
  now = Date.now()
): ParsedImport => {
  const books: Book[] = [];
  const skipped: string[] = [];
  let currentDate = '';

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || /^[-–—_*]{3,}$/.test(line)) continue;

    const header = line.match(/^#{1,6}\s*(.*)$/);
    if (header) {
      currentDate = parseFinishedDateInput(header[1].replace(/\*/g, '')) ?? '';
      continue;
    }

    const item = line.match(/^\d+\s*[.)-]\s*(.+)$/);
    if (!item) {
      skipped.push(line);
      continue;
    }

    // Segmentos separados por " · ": título/autor · páginas [· disciplina]
    const segments = item[1].split(/\s*[·•|]\s*/);
    const pagesMatch = (segments[1] ?? '').match(/^(\d+)\s*(?:p(?:ágs?|áginas|gs?)?\.?)?$/i);
    if (segments.length < 2 || !pagesMatch) {
      skipped.push(line);
      continue;
    }
    const rest = segments[0].trim();
    const totalPages = parseInt(pagesMatch[1], 10);
    const subject = matchSubject(segments[2] ?? '');
    if (subject === null) {
      skipped.push(line);
      continue;
    }

    let title: string;
    let author = '';
    const italicEnd = rest.startsWith('*') ? rest.lastIndexOf('*,') : -1;
    if (italicEnd > 0) {
      title = rest.slice(1, italicEnd);
      author = rest.slice(italicEnd + 2);
    } else {
      const comma = rest.lastIndexOf(', ');
      if (comma > 0) {
        title = rest.slice(0, comma);
        author = rest.slice(comma + 2);
      } else {
        title = rest;
      }
    }
    title = title.replace(/\*/g, '').trim().slice(0, MAX_TITLE);
    author = author.replace(/\*/g, '').trim().slice(0, MAX_AUTHOR);

    if (!title || !(totalPages >= 1 && totalPages <= MAX_PAGES)) {
      skipped.push(line);
      continue;
    }

    books.push({
      id: newBookId(),
      title,
      author,
      totalPages,
      finishedDate: currentDate,
      subject,
      // addedAt crescente preserva a ordem da lista dentro do mesmo ano
      addedAt: now + books.length,
    });
  }

  return { books, skipped };
};
