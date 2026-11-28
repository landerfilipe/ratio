// --- Firebase Configuration (isolado para melhor tree-shaking) ---
import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';

const firebaseConfig = {
  apiKey: 'AIzaSyBnlxuas5xmymrPxfhpazArQ0HbtpmGfgM',
  authDomain: 'ratio-5bfb8.firebaseapp.com',
  projectId: 'ratio-5bfb8',
  storageBucket: 'ratio-5bfb8.firebasestorage.app',
  messagingSenderId: '898252667000',
  appId: '1:898252667000:web:52285afd441aae47b0d58d',
  measurementId: 'G-2WCW0LX4T6',
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
// Persistência offline via cache IndexedDB com sincronização multi-aba:
// evita o fallback para cache em memória quando o app está aberto em mais
// de uma aba/janela (ex.: PWA instalado + aba do navegador).
export const db = initializeFirestore(app, {
  localCache: persistentLocalCache({
    tabManager: persistentMultipleTabManager(),
  }),
});
export const appId = 'ratio-5bfb8';

// Pré-carrega o iframe de autenticação (gapi + firebaseapp.com/__/auth/iframe).
// No Chrome/Edge/Firefox desktop o SDK só faz isso dentro do signInWithPopup,
// e a espera pela rede antes do window.open faz o navegador perder o "gesto do
// usuário" e bloquear o popup (auth/popup-blocked). Carregando antes, o clique
// abre o popup imediatamente. Não toca no Firestore.
// Usa API interna do SDK (testada no firebase 12.x); se mudar, vira no-op.
export const preloadAuthPopupResolver = (): void => {
  const resolver = (
    auth as unknown as {
      _popupRedirectResolver?: { _initialize?: (a: typeof auth) => Promise<unknown> };
    }
  )._popupRedirectResolver;
  resolver?._initialize?.(auth).catch(() => {
    /* falha aqui não impede o login: o SDK tenta de novo no clique */
  });
};
