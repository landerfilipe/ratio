// --- Aba Leituras: livros lidos, numerados em ordem cronológica, com o ano
// numa etiqueta e o ícone da disciplina. Os dados vêm do hook useReadingList
// (chamado no App); esta view só exibe e devolve a nova lista via onSave.
import React, { useMemo, useState } from 'react';
import { AlertCircle, BookOpen, Edit2, Plus, Trash2, Upload, X } from 'lucide-react';
import { getThemeClasses, ICON_SOLID_STYLE, TEXT_GRADIENT } from '../lib/theme';
import { normalizeString, triggerHaptic } from '../lib/helpers';
import { FIXED_SUBJECTS } from '../lib/subjects';
import { SubjectIcon } from '../components/SubjectIcon';
import {
  MAX_AUTHOR,
  MAX_BOOKS,
  MAX_PAGES,
  MAX_TITLE,
  matchSubject,
  newBookId,
  parseFinishedDateInput,
  parseReadingListText,
  sortChronologically,
  yearTag,
} from '../lib/readings';
import type { Book } from '../types';

interface BookDraft {
  title: string;
  author: string;
  totalPages: string;
  finishedDate: string;
  subject: string;
}

const currentYearString = () => String(new Date().getFullYear());

// Novo livro já vem marcado no ano atual (sem mexer = ano da inserção)
const makeEmptyDraft = (): BookDraft => ({
  title: '',
  author: '',
  totalPages: '',
  finishedDate: currentYearString(),
  subject: '',
});

const FIRST_YEAR = 1950;

// Anos disponíveis na lista: do atual até FIRST_YEAR. Se o valor do livro não
// estiver nela (ex.: período "2007-2015" vindo da importação), entra no topo.
const yearOptions = (current: string): { value: string; label: string }[] => {
  const options: { value: string; label: string }[] = [];
  for (let y = new Date().getFullYear(); y >= FIRST_YEAR; y--) {
    options.push({ value: String(y), label: String(y) });
  }
  if (current && !options.some((o) => o.value === current)) {
    options.unshift({ value: current, label: yearTag(current) ?? current });
  }
  return options;
};

const formatNumber = (n: number) => n.toLocaleString('pt-BR');

// Sugestões do autocompletar: primeiro os que começam com o texto, depois os
// que contêm. Igual exato não aparece (já está escrito certo).
const matchSuggestions = <T,>(
  items: T[],
  getText: (item: T) => string,
  input: string,
  limit = 6
): T[] => {
  const query = normalizeString(input);
  if (!query) return [];
  const startsWith: T[] = [];
  const contains: T[] = [];
  for (const item of items) {
    const text = normalizeString(getText(item));
    if (text === query) continue;
    if (text.startsWith(query)) startsWith.push(item);
    else if (text.includes(query)) contains.push(item);
  }
  return [...startsWith, ...contains].slice(0, limit);
};

// Valida o rascunho e devolve os campos normalizados (ou uma mensagem de erro)
// keepSubject: disciplina que o livro já tinha. Se ela saiu da lista (ex.:
// "Estudos Sociais"), o livro continua podendo ser salvo sem trocá-la.
const parseDraft = (
  draft: BookDraft,
  keepSubject = ''
):
  | { ok: true; value: Omit<Book, 'id' | 'addedAt'> }
  | { ok: false; error: string } => {
  const title = draft.title.trim();
  const author = draft.author.trim();
  const totalPages = parseInt(draft.totalPages, 10);
  const finishedDate = parseFinishedDateInput(draft.finishedDate);
  const subject =
    keepSubject && draft.subject === keepSubject
      ? keepSubject
      : matchSubject(draft.subject);

  if (!title) return { ok: false, error: 'Informe o título do livro.' };
  if (title.length > MAX_TITLE)
    return { ok: false, error: `Título muito longo (máx. ${MAX_TITLE}).` };
  if (author.length > MAX_AUTHOR)
    return { ok: false, error: `Autor muito longo (máx. ${MAX_AUTHOR}).` };
  if (!Number.isFinite(totalPages) || totalPages < 1 || totalPages > MAX_PAGES)
    return { ok: false, error: 'Informe o número de páginas.' };
  if (finishedDate === null) return { ok: false, error: 'Ano inválido.' };
  if (subject === null) return { ok: false, error: 'Disciplina inválida.' };

  return {
    ok: true,
    value: {
      title,
      author,
      totalPages,
      // Sem ano informado = ano da inserção
      finishedDate: finishedDate || currentYearString(),
      subject,
    },
  };
};

interface ReadingsViewProps {
  books: Book[] | null;
  loadError: string | null;
  saveError: string | null;
  onRetry: () => void;
  onSave: (next: Book[]) => Promise<boolean>;
  isDarkMode: boolean;
}

export default function ReadingsView({
  books,
  loadError,
  saveError,
  onRetry,
  onSave,
  isDarkMode,
}: ReadingsViewProps) {
  const THEME = getThemeClasses(isDarkMode);

  const [search, setSearch] = useState('');
  const [isAdding, setIsAdding] = useState(false);
  const [addDraft, setAddDraft] = useState<BookDraft>(makeEmptyDraft);
  const [addError, setAddError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<BookDraft>(makeEmptyDraft);
  const [editError, setEditError] = useState<string | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [importText, setImportText] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  // Qual campo está com a lista de sugestões aberta (ex.: 'add-title')
  const [openSuggest, setOpenSuggest] = useState<string | null>(null);

  // Número corrido: posição na ordem cronológica (1 = primeiro lido)
  const numbered = useMemo(
    () =>
      sortChronologically(books ?? []).map((book, index) => ({
        book,
        number: index + 1,
      })),
    [books]
  );

  // Títulos já cadastrados (um por título, a leitura mais recente) e autores
  // únicos — alimentam o autocompletar para manter a mesma grafia.
  const knownTitles = useMemo(() => {
    const byTitle = new Map<string, Book>();
    numbered.forEach(({ book }) => byTitle.set(normalizeString(book.title), book));
    return [...byTitle.values()].sort((a, b) => a.title.localeCompare(b.title, 'pt-BR'));
  }, [numbered]);

  const knownAuthors = useMemo(() => {
    const byAuthor = new Map<string, string>();
    (books ?? []).forEach((b) => {
      const author = b.author.trim();
      const key = normalizeString(author);
      if (author && !byAuthor.has(key)) byAuthor.set(key, author);
    });
    return [...byAuthor.values()].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [books]);

  const stats = useMemo(() => {
    const currentYear = String(new Date().getFullYear());
    let pages = 0;
    let thisYear = 0;
    numbered.forEach(({ book }) => {
      pages += book.totalPages;
      if (yearTag(book.finishedDate) === currentYear) thisYear++;
    });
    return { count: numbered.length, pages, thisYear, currentYear };
  }, [numbered]);

  // Lista corrida, mais recente primeiro (maior número no topo)
  const visible = useMemo(() => {
    const query = normalizeString(search.trim());
    const result: { book: Book; number: number }[] = [];
    for (let i = numbered.length - 1; i >= 0; i--) {
      const entry = numbered[i];
      if (query) {
        const haystack = normalizeString(
          [entry.book.title, entry.book.author, entry.book.subject].join(' ')
        );
        if (!haystack.includes(query)) continue;
      }
      result.push(entry);
    }
    return result;
  }, [numbered, search]);

  const importPreview = useMemo(
    () => (importText.trim() ? parseReadingListText(importText) : null),
    [importText]
  );

  const inputClass = `w-full rounded-xl border p-4 outline-none font-medium focus:border-[#EAB308E6] ${THEME.input}`;
  const smallInputClass = `w-full rounded-xl border p-3 outline-none text-sm font-medium focus:border-[#EAB308E6] ${THEME.input}`;
  const labelClass = `block text-xs font-bold ${THEME.textMuted} uppercase mb-1`;
  const smallLabelClass = `block text-[10px] font-bold uppercase mb-1 ${THEME.textMuted}`;
  const secondaryButtonClass = `px-3 py-2 rounded-lg text-xs font-bold border ${
    isDarkMode
      ? 'border-neutral-700 text-neutral-300 hover:bg-neutral-800'
      : 'border-slate-200 text-slate-600 hover:bg-slate-50'
  }`;
  const primarySmallButtonClass =
    'px-3 py-2 rounded-lg text-xs font-bold bg-gradient-to-br from-[#FDE047E6] to-[#EAB308E6] text-black disabled:opacity-50';

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!books) return;
    if (books.length >= MAX_BOOKS) {
      setAddError(`Limite de ${MAX_BOOKS} livros atingido.`);
      return;
    }
    const parsed = parseDraft(addDraft);
    if (!parsed.ok) {
      setAddError(parsed.error);
      return;
    }
    triggerHaptic();
    onSave([...books, { id: newBookId(), addedAt: Date.now(), ...parsed.value }]);
    setAddDraft(makeEmptyDraft());
    setAddError(null);
    setIsAdding(false);
    setSearch('');
  };

  const startEdit = (book: Book) => {
    triggerHaptic();
    setEditingId(book.id);
    setDeleteConfirmId(null);
    setEditError(null);
    setEditDraft({
      title: book.title,
      author: book.author,
      totalPages: String(book.totalPages),
      // Data exata antiga (AAAA-MM-DD) vira só o ano
      finishedDate: /^\d{4}-\d{2}-\d{2}$/.test(book.finishedDate)
        ? book.finishedDate.slice(0, 4)
        : book.finishedDate,
      subject: book.subject,
    });
  };

  const handleSaveEdit = (id: string) => {
    if (!books) return;
    const original = books.find((b) => b.id === id);
    const parsed = parseDraft(editDraft, original?.subject);
    if (!parsed.ok) {
      setEditError(parsed.error);
      return;
    }
    triggerHaptic();
    onSave(books.map((b) => (b.id === id ? { ...b, ...parsed.value } : b)));
    setEditingId(null);
  };

  const handleDelete = (id: string) => {
    if (!books) return;
    triggerHaptic();
    onSave(books.filter((b) => b.id !== id));
    setDeleteConfirmId(null);
  };

  const handleImport = () => {
    if (!books || !importPreview || importPreview.books.length === 0) return;
    if (books.length + importPreview.books.length > MAX_BOOKS) {
      setImportError(`Limite de ${MAX_BOOKS} livros seria ultrapassado.`);
      return;
    }
    triggerHaptic();
    onSave([...books, ...importPreview.books]);
    setImportText('');
    setImportError(null);
    setIsImporting(false);
    setSearch('');
  };

  // Lista de sugestões no mesmo visual da busca de disciplina do "Registrar
  // Estudo". Fica no fluxo da página (não flutua) para não ser cortada pelo
  // cartão da lista quando aparece na edição.
  const renderSuggestions = (
    items: { key: string; primary: string; secondary?: string; onPick: () => void }[]
  ) =>
    items.length > 0 ? (
      <div
        className={`mt-2 rounded-xl shadow-2xl border max-h-60 overflow-y-auto ${
          isDarkMode ? 'bg-neutral-900 border-neutral-800' : 'bg-white border-slate-200'
        }`}
      >
        {items.map((item) => (
          <div
            key={item.key}
            // onMouseDown + preventDefault: escolhe antes do campo perder o foco
            onMouseDown={(e) => {
              e.preventDefault();
              item.onPick();
              setOpenSuggest(null);
              triggerHaptic();
            }}
            className={`px-4 py-3 cursor-pointer text-sm border-b last:border-0 font-medium ${
              isDarkMode
                ? 'border-neutral-800 hover:bg-neutral-800 text-neutral-200'
                : 'border-slate-100 hover:bg-slate-50 text-slate-700'
            }`}
          >
            {item.primary}
            {item.secondary && (
              <span className={`block text-[11px] mt-0.5 ${THEME.textMuted}`}>
                {item.secondary}
              </span>
            )}
          </div>
        ))}
      </div>
    ) : null;

  const renderDraftFields = (
    draft: BookDraft,
    setDraft: (d: BookDraft) => void,
    clearError: () => void,
    small: boolean
  ) => {
    const input = small ? smallInputClass : inputClass;
    const label = small ? smallLabelClass : labelClass;
    const scope = small ? 'edit' : 'add';
    const update = (patch: Partial<BookDraft>) => {
      setDraft({ ...draft, ...patch });
      clearError();
    };
    const titleMatches =
      openSuggest === `${scope}-title`
        ? matchSuggestions(knownTitles, (b) => b.title, draft.title)
        : [];
    const authorMatches =
      openSuggest === `${scope}-author`
        ? matchSuggestions(knownAuthors, (a) => a, draft.author)
        : [];
    return (
      <>
        <div>
          <label className={label}>Título</label>
          <input
            type='text'
            maxLength={MAX_TITLE}
            placeholder='Título do livro'
            value={draft.title}
            onChange={(e) => {
              update({ title: e.target.value });
              setOpenSuggest(`${scope}-title`);
            }}
            onFocus={() => setOpenSuggest(`${scope}-title`)}
            onBlur={() => setOpenSuggest(null)}
            autoComplete='off'
            className={input}
          />
          {renderSuggestions(
            titleMatches.map((b) => ({
              key: b.id,
              primary: b.title,
              secondary: [b.author, `${formatNumber(b.totalPages)} págs`]
                .filter(Boolean)
                .join(' • '),
              // Releitura: completa autor, páginas e disciplina se estiverem vazios
              onPick: () =>
                update({
                  title: b.title,
                  author: draft.author.trim() ? draft.author : b.author,
                  totalPages: draft.totalPages.trim()
                    ? draft.totalPages
                    : String(b.totalPages),
                  subject: draft.subject || b.subject,
                }),
            }))
          )}
        </div>
        <div>
          <label className={label}>Autor</label>
          <input
            type='text'
            maxLength={MAX_AUTHOR}
            placeholder='Nome do autor'
            value={draft.author}
            onChange={(e) => {
              update({ author: e.target.value });
              setOpenSuggest(`${scope}-author`);
            }}
            onFocus={() => setOpenSuggest(`${scope}-author`)}
            onBlur={() => setOpenSuggest(null)}
            autoComplete='off'
            className={input}
          />
          {renderSuggestions(
            authorMatches.map((author) => ({
              key: author,
              primary: author,
              onPick: () => update({ author }),
            }))
          )}
        </div>
        <div className={`grid grid-cols-2 ${small ? 'gap-3' : 'gap-4'}`}>
          <div>
            <label className={label}>Páginas</label>
            <input
              type='number'
              inputMode='numeric'
              min='1'
              placeholder='300'
              value={draft.totalPages}
              onChange={(e) => update({ totalPages: e.target.value })}
              className={input}
            />
          </div>
          <div>
            <label className={label}>Ano</label>
            <select
              value={draft.finishedDate || currentYearString()}
              onChange={(e) => update({ finishedDate: e.target.value })}
              className={input}
            >
              {yearOptions(draft.finishedDate).map(({ value, label: optionLabel }) => (
                <option key={value} value={value}>
                  {optionLabel}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div>
          <label className={label}>Disciplina</label>
          <select
            value={draft.subject}
            onChange={(e) => update({ subject: e.target.value })}
            className={input}
          >
            <option value=''>Sem disciplina</option>
            {draft.subject && !FIXED_SUBJECTS.includes(draft.subject) && (
              <option value={draft.subject}>{draft.subject} (antiga)</option>
            )}
            {FIXED_SUBJECTS.map((subject) => (
              <option key={subject} value={subject}>
                {subject}
              </option>
            ))}
          </select>
        </div>
      </>
    );
  };

  const renderErrorLine = (message: string | null) =>
    message ? (
      <div className='text-xs text-red-500 flex items-center gap-1 font-bold'>
        <AlertCircle className='h-3 w-3' />
        {message}
      </div>
    ) : null;

  const renderBook = ({ book, number }: { book: Book; number: number }) => {
    if (editingId === book.id) {
      return (
        <div key={book.id} className='p-4 space-y-3'>
          {renderDraftFields(editDraft, setEditDraft, () => setEditError(null), true)}
          {renderErrorLine(editError)}
          <div className='flex justify-end gap-2'>
            <button onClick={() => setEditingId(null)} className={secondaryButtonClass}>
              Cancelar
            </button>
            <button
              onClick={() => handleSaveEdit(book.id)}
              className={primarySmallButtonClass}
            >
              Salvar
            </button>
          </div>
        </div>
      );
    }

    const tag = yearTag(book.finishedDate);
    return (
      <div
        key={book.id}
        className={`px-4 py-3 transition ${
          isDarkMode ? 'hover:bg-neutral-900' : 'hover:bg-slate-50'
        }`}
      >
        <div className='flex items-center justify-between gap-2'>
          <div className='flex flex-1 min-w-0 items-center gap-3 pr-1'>
            <span className='flex h-[32px] w-[32px] shrink-0 items-center justify-center rounded-full bg-[#FACC15E6]'>
              {book.subject ? (
                <SubjectIcon
                  subject={book.subject}
                  className='h-[16px] w-[16px]'
                  color='#0a0a0a'
                />
              ) : (
                <BookOpen className='h-[16px] w-[16px]' color='#0a0a0a' />
              )}
            </span>
            <div className='min-w-0'>
              <h3
                className={`font-semibold text-[14px] break-words leading-tight ${THEME.text}`}
              >
                {number}. {book.title}
              </h3>
              <p className={`text-[11px] ${THEME.textMuted} mt-1 font-medium break-words`}>
                {book.author || 'Autor não informado'}
                <span className='mx-1'>•</span>
                {formatNumber(book.totalPages)} págs
              </p>
            </div>
          </div>
          <div className='flex items-center gap-1 shrink-0'>
            {tag && (
              <span
                className={`px-2 py-1 rounded text-[12px] font-bold whitespace-nowrap ${
                  isDarkMode
                    ? 'bg-neutral-800 text-neutral-300'
                    : 'bg-white border text-slate-600'
                }`}
              >
                {tag}
              </span>
            )}
            <button
              onClick={() => startEdit(book)}
              aria-label='Editar livro'
              className={`text-neutral-500 hover:text-[#EAB308E6] transition p-2 rounded-full ${
                isDarkMode ? 'hover:bg-neutral-800' : 'hover:bg-yellow-50'
              }`}
            >
              <Edit2 className='h-4 w-4' />
            </button>
            {deleteConfirmId === book.id ? (
              <div className='flex items-center gap-2 px-1'>
                <button
                  onClick={() => handleDelete(book.id)}
                  className='text-red-500 font-bold text-xs hover:underline'
                >
                  Sim
                </button>
                <button
                  onClick={() => setDeleteConfirmId(null)}
                  className={`${THEME.textMuted} font-bold text-xs hover:underline`}
                >
                  Não
                </button>
              </div>
            ) : (
              <button
                onClick={() => setDeleteConfirmId(book.id)}
                aria-label='Excluir livro'
                className={`text-neutral-500 hover:text-red-500 transition p-2 rounded-full ${
                  isDarkMode ? 'hover:bg-neutral-800' : 'hover:bg-red-50'
                }`}
              >
                <Trash2 className='h-4 w-4' />
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className='space-y-6 animate-in fade-in duration-300'>
      <div className='px-1 pt-2'>
        <p className={`text-[10px] font-bold uppercase tracking-wider ${THEME.textMuted}`}>
          Biblioteca
        </p>
        <h2 className={`mt-1 text-base font-bold ${THEME.text}`}>O que já li?</h2>
      </div>

      {loadError ? (
        <div className={`${THEME.card} rounded-2xl border p-8 text-center shadow-sm`}>
          <p className={`text-sm font-medium ${THEME.textMuted}`}>{loadError}</p>
          <button onClick={onRetry} className={`mt-4 ${primarySmallButtonClass}`}>
            Tentar novamente
          </button>
        </div>
      ) : books === null ? (
        <div className='space-y-4 animate-pulse'>
          {[1, 2].map((i) => (
            <div
              key={i}
              className={`rounded-2xl ${isDarkMode ? 'bg-neutral-900' : 'bg-slate-100'}`}
              style={{ height: i === 1 ? 96 : 320 }}
            />
          ))}
        </div>
      ) : (
        <>
          <section className={`${THEME.card} rounded-2xl border shadow-sm grid grid-cols-3`}>
            {[
              { label: 'Livros', value: formatNumber(stats.count) },
              { label: 'Páginas', value: formatNumber(stats.pages) },
              { label: `Em ${stats.currentYear}`, value: formatNumber(stats.thisYear) },
            ].map(({ label, value }, i) => (
              <div
                key={label}
                className={`p-4 text-center ${
                  i > 0 ? (isDarkMode ? 'border-l border-neutral-800' : 'border-l border-slate-100') : ''
                }`}
              >
                <p className={`text-xl font-extrabold ${TEXT_GRADIENT}`}>{value}</p>
                <p className={`mt-0.5 text-[10px] font-bold uppercase ${THEME.textMuted}`}>
                  {label}
                </p>
              </div>
            ))}
          </section>

          {saveError && <div className='px-1'>{renderErrorLine(saveError)}</div>}

          {numbered.length > 0 && (
            <input
              type='text'
              placeholder='Buscar livro, autor ou disciplina...'
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className={`w-full rounded-xl border px-4 py-3 outline-none text-sm font-medium shadow-sm focus:border-[#EAB308E6] ${THEME.input}`}
            />
          )}

          <section className={`${THEME.card} p-6 rounded-2xl border shadow-sm`}>
            <button
              type='button'
              onClick={() => {
                setIsAdding((v) => !v);
                setAddError(null);
                triggerHaptic();
              }}
              aria-expanded={isAdding}
              className={`w-full text-lg font-bold flex items-center justify-between gap-2 ${THEME.text}`}
            >
              <span className='flex items-center gap-2'>
                <Plus className='h-5 w-5 bg-gradient-to-br from-[#FDE047E6] to-[#EAB308E6] text-black rounded-full p-1 shadow-sm' />
                Adicionar Livro
              </span>
              {isAdding && <X className='h-4 w-4' style={ICON_SOLID_STYLE} />}
            </button>

            {isAdding && (
              <form onSubmit={handleAdd} className='flex flex-col gap-4 mt-6'>
                {renderDraftFields(addDraft, setAddDraft, () => setAddError(null), false)}
                {renderErrorLine(addError)}
                <button
                  type='submit'
                  className='w-full bg-gradient-to-br from-[#FDE047E6] to-[#EAB308E6] hover:to-[#CA8A04E6] text-black font-bold py-4 px-4 rounded-xl shadow-lg flex items-center justify-center gap-2 transition-transform active:scale-95'
                >
                  Salvar
                </button>
              </form>
            )}
          </section>

          <div className={`${THEME.card} rounded-2xl border overflow-hidden shadow-sm`}>
            {numbered.length === 0 ? (
              <div className={`p-12 text-center text-sm ${THEME.textMuted}`}>
                <p>Nenhum livro registrado ainda.</p>
              </div>
            ) : (
              <>
                {visible.length === 0 && (
                  <div className={`p-8 text-center text-sm ${THEME.textMuted}`}>
                    Nenhum livro encontrado para "{search}".
                  </div>
                )}
                <div
                  className={`divide-y ${
                    isDarkMode ? 'divide-neutral-800' : 'divide-slate-100'
                  }`}
                >
                  {visible.map(renderBook)}
                </div>
              </>
            )}
          </div>


          <section className={`${THEME.card} p-6 rounded-2xl border shadow-sm`}>
            <button
              type='button'
              onClick={() => {
                setIsImporting((v) => !v);
                setImportError(null);
                triggerHaptic();
              }}
              aria-expanded={isImporting}
              className={`w-full text-lg font-bold flex items-center justify-between gap-2 ${THEME.text}`}
            >
              <span className='flex items-center gap-2'>
                <Upload className='h-5 w-5' style={ICON_SOLID_STYLE} />
                Importar Lista
              </span>
              {isImporting && <X className='h-4 w-4' style={ICON_SOLID_STYLE} />}
            </button>

            {isImporting && (
              <div className='flex flex-col gap-4 mt-6'>
                <p className={`text-xs font-medium ${THEME.textMuted} leading-relaxed`}>
                  Cole a lista com o ano como título e um livro por linha. A disciplina
                  é opcional:
                  <span
                    className={`block mt-2 rounded-lg p-3 font-mono text-[11px] whitespace-pre overflow-x-auto ${
                      isDarkMode ? 'bg-neutral-950 text-neutral-400' : 'bg-slate-50'
                    }`}
                  >
                    {'## 2017\n1. *Título*, Autor · 287\n2. *Título*, Autor · 287 · Astronomia'}
                  </span>
                </p>
                <textarea
                  rows={8}
                  value={importText}
                  onChange={(e) => {
                    setImportText(e.target.value);
                    setImportError(null);
                  }}
                  placeholder='Cole aqui...'
                  className={`w-full rounded-xl border p-4 outline-none text-sm font-medium resize-y focus:border-[#EAB308E6] ${THEME.input}`}
                />
                {importPreview && (
                  <div className={`text-xs font-bold ${THEME.textMuted} space-y-1`}>
                    <p>
                      <span className='text-[#EAB308E6]'>
                        {importPreview.books.length}
                      </span>{' '}
                      livros reconhecidos
                      {importPreview.skipped.length > 0 &&
                        ` · ${importPreview.skipped.length} linhas ignoradas`}
                    </p>
                    {importPreview.skipped.slice(0, 3).map((line, i) => (
                      <p key={i} className='font-medium truncate'>
                        Ignorada: {line}
                      </p>
                    ))}
                    {books.length > 0 && importPreview.books.length > 0 && (
                      <p className='font-medium'>
                        Os livros serão somados aos {books.length} que você já tem.
                      </p>
                    )}
                  </div>
                )}
                {renderErrorLine(importError)}
                <button
                  type='button'
                  onClick={handleImport}
                  disabled={!importPreview || importPreview.books.length === 0}
                  className='w-full bg-gradient-to-br from-[#FDE047E6] to-[#EAB308E6] hover:to-[#CA8A04E6] text-black font-bold py-4 px-4 rounded-xl shadow-lg flex items-center justify-center gap-2 transition-transform active:scale-95 disabled:opacity-50'
                >
                  {importPreview && importPreview.books.length > 0
                    ? `Importar ${importPreview.books.length} livros`
                    : 'Importar'}
                </button>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
