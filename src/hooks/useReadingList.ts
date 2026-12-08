// --- Lista de leituras ---
// Um único documento por usuário: artifacts/{appId}/users/{uid}/reading/main
// com { books: Book[] }.
// Requisito de uso mínimo do Firestore: NÃO usa onSnapshot. Faz 1 getDoc só
// na primeira vez que a aba Leituras é aberta na sessão; o resultado fica em
// memória (este hook é chamado no App, então sobrevive à troca de views).
// Escritas só acontecem em ação do usuário (adicionar/editar/excluir/importar).
import { useCallback, useEffect, useRef, useState } from 'react';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { db, appId } from '../lib/firebase';
import type { Book, User } from '../types';
import { renameSubject } from '../lib/readings';

const readingRef = (uid: string) =>
  doc(db, 'artifacts', appId, 'users', uid, 'reading', 'main');

// Defensivo: descarta itens malformados vindos do banco e completa campos
// opcionais (subject) que podem faltar em itens antigos. Disciplina renomeada
// (ex.: Bíblia -> Religião) já chega com o nome novo e é gravada assim na
// próxima alteração da lista.
const toBook = (value: unknown): Book | null => {
  if (!value || typeof value !== 'object') return null;
  const b = value as Record<string, unknown>;
  if (
    typeof b.id !== 'string' ||
    typeof b.title !== 'string' ||
    typeof b.author !== 'string' ||
    typeof b.totalPages !== 'number' ||
    typeof b.finishedDate !== 'string' ||
    typeof b.addedAt !== 'number'
  )
    return null;
  return {
    id: b.id,
    title: b.title,
    author: b.author,
    totalPages: b.totalPages,
    finishedDate: b.finishedDate,
    subject: typeof b.subject === 'string' ? renameSubject(b.subject) : '',
    addedAt: b.addedAt,
  };
};

type Scoped<T> = { uid: string; value: T };

export const useReadingList = (user: User | null, active: boolean) => {
  const uid = user?.uid ?? null;
  // Os dados ficam "carimbados" com o uid: ao trocar de conta ou sair,
  // a lista anterior deixa de ser exibida sem precisar de reset manual.
  const [data, setData] = useState<Scoped<Book[]> | null>(null);
  const [loadError, setLoadError] = useState<Scoped<string> | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const inFlight = useRef<string | null>(null);

  const books = data && data.uid === uid ? data.value : null;
  const currentLoadError =
    loadError && loadError.uid === uid ? loadError.value : null;

  useEffect(() => {
    if (!active || !uid || books !== null || currentLoadError) return;
    if (inFlight.current === uid) return;
    inFlight.current = uid;
    getDoc(readingRef(uid))
      .then((snap) => {
        const raw = snap.exists() ? snap.data().books : [];
        setData({
          uid,
          value: Array.isArray(raw)
            ? raw.map(toBook).filter((b): b is Book => b !== null)
            : [],
        });
      })
      .catch((error) => {
        console.error('Error fetching reading list:', error);
        setLoadError({
          uid,
          value: 'Não foi possível carregar suas leituras.',
        });
      })
      .finally(() => {
        if (inFlight.current === uid) inFlight.current = null;
      });
  }, [active, uid, books, currentLoadError, attempt]);

  const retryLoad = useCallback(() => {
    setLoadError(null);
    setAttempt((n) => n + 1);
  }, []);

  // Atualização otimista: a tela muda na hora e o Firestore grava em seguida.
  // Se a gravação for rejeitada, volta ao estado anterior.
  const saveBooks = useCallback(
    async (next: Book[]): Promise<boolean> => {
      if (!uid || books === null) return false;
      const previous = books;
      setData({ uid, value: next });
      setSaveError(null);
      try {
        await setDoc(readingRef(uid), { books: next });
        return true;
      } catch (error) {
        console.error('Error saving reading list:', error);
        setData((current) =>
          current && current.uid === uid ? { uid, value: previous } : current
        );
        setSaveError('Não foi possível salvar. Tente novamente.');
        return false;
      }
    },
    [uid, books]
  );

  return {
    books,
    loadError: currentLoadError,
    saveError,
    retryLoad,
    saveBooks,
  };
};
