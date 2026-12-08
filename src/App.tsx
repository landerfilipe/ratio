import React, {
  useState,
  useEffect,
  useMemo,
  useRef,
  useCallback,
  Suspense,
} from 'react';
import {
  signInWithPopup,
  linkWithPopup,
  GoogleAuthProvider,
  onAuthStateChanged,
  signOut,
} from 'firebase/auth';
import {
  collection,
  addDoc,
  onSnapshot,
  doc,
  deleteDoc,
  setDoc,
  getDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  Clock,
  Trash2,
  TrendingUp,
  Plus,
  LogOut,
  History,
  Calendar as CalendarIcon,
  CalendarDays,
  ArrowDown,
  ArrowUp,
  Search,
  AlertCircle,
  Home,
  Activity,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  User as UserIcon,
  MapPin,
  Save,
  Trophy,
  Edit2,
  X,
  Check,
  Timer,
  Play,
  Pause,
  RotateCcw,
  Hourglass,
  Flame,
  BookOpen,
} from 'lucide-react';

// --- LAZY LOADING: StatisticsView contém todo o Recharts (~400KB) ---
// Só é carregado quando o usuário acessa a view 'statistics'
const StatisticsView = React.lazy(() => import('./views/StatisticsView'));

// Skeleton fallback while StatisticsView loads
const StatisticsSkeleton = ({ isDarkMode }: { isDarkMode: boolean }) => (
  <div className='space-y-6 animate-pulse'>
    {[1, 2, 3, 4].map((i) => (
      <div
        key={i}
        className={`rounded-2xl p-6 ${
          isDarkMode ? 'bg-neutral-900' : 'bg-slate-100'
        }`}
        style={{ height: i === 1 ? 200 : 280 }}
      />
    ))}
  </div>
);

// --- Imports from lib/ modules (Code Splitting) ---
import { auth, db, appId, preloadAuthPopupResolver } from './lib/firebase';
import { FIXED_SUBJECTS } from './lib/subjects';
import { SubjectIcon } from './components/SubjectIcon';
import {
  formatDurationDetailed,
  formatGoalDuration,
  formatTimeComponents,
  normalizeString,
  triggerHaptic,
  getRangeLabel,
  getDaysFromRange,
} from './lib/helpers';
import {
  TEXT_GRADIENT,
  ICON_SOLID_COLOR,
  ICON_SOLID_STYLE,
  ICON_HEADER_STYLE,
  getThemeClasses,
  getPercentStyle,
} from './lib/theme';
import type {
  StudySession,
  UserProfile,
  TimeRange,
  SortOrder,
  ViewState,
  TimerMode,
  User,
} from './types';
import { LoginSkeleton } from './components/Skeletons';
import ReadingsView from './views/ReadingsView';
import { useReadingList } from './hooks/useReadingList';

const DASHBOARD_PERIODS: { range: TimeRange; label: string }[] = [
  { range: 'day',      label: 'Hoje' },
  { range: '7_days',   label: '7d' },
  { range: '14_days',  label: '14d' },
  { range: '30_days',  label: '30d' },
  { range: '90_days',  label: '90d' },
  { range: '180_days', label: '180d' },
  { range: '360_days', label: '360d' },
];

const STATISTICS_PERIODS: {
  days: number;
  label: string;
}[] = [
  { days: 1,   label: 'Hoje' },
  { days: 7,   label: '7d' },
  { days: 14,  label: '14d' },
  { days: 30,  label: '30d' },
  { days: 90,  label: '90d' },
  { days: 180, label: '180d' },
  { days: 360, label: '360d' },
];

const getPeriodGoalMinutes = (
  days: number,
  dailyGoalMinutes = 180
): number => dailyGoalMinutes * days;

const getLocalDateKey = (date: Date): string => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const getSmoothSvgPath = (points: { x: number; y: number }[]): string => {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;

  let path = `M ${points[0].x} ${points[0].y}`;
  for (let index = 0; index < points.length - 1; index++) {
    const current = points[index];
    const next = points[index + 1];
    const midpointX = (current.x + next.x) / 2;
    const midpointY = (current.y + next.y) / 2;
    path += ` Q ${current.x} ${current.y}, ${midpointX.toFixed(1)} ${midpointY.toFixed(1)}`;
  }

  const last = points[points.length - 1];
  return `${path} Q ${last.x} ${last.y}, ${last.x} ${last.y}`;
};

export default function App() {
  const isDarkMode = true;

  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [sessions, setSessions] = useState<StudySession[]>([]);
  const [authError, setAuthError] = useState<string | null>(null);

  const [subjectInput, setSubjectInput] = useState('');
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [duration, setDuration] = useState('');
  const [selectedDate, setSelectedDate] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const [profile, setProfile] = useState<UserProfile>({
    name: '',
    surname: '',
    birthdate: '',
    location: '',
    bio: '',
    photoUrl: '',
    dailyGoalMinutes: 180,
  });
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [isEditingGoal, setIsEditingGoal] = useState(false);
  const [tempGoal, setTempGoal] = useState('180');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [view, setView] = useState<ViewState>('home');
  // Leituras: 1 getDoc só na primeira abertura da aba (sem listener)
  const readingList = useReadingList(user, view === 'readings');
  const [chartType, setChartType] = useState<'pie' | 'radar' | 'bar'>('pie');

  const [timeRange, setTimeRange] = useState<TimeRange>('day');
  const [lineChartRange, setLineChartRange] = useState<TimeRange>('30_days');
  const [dailyRhythmRange, setDailyRhythmRange] =
    useState<TimeRange>('30_days');
  const [sortOrder, setSortOrder] = useState<SortOrder>('desc');

  const [heatmapYear, setHeatmapYear] = useState(new Date().getFullYear());
  const [currentMonth, setCurrentMonth] = useState(new Date());
  const [selectedCalendarDate, setSelectedCalendarDate] = useState(new Date());

  // Confirm delete state
  const [deleteConfirmationId, setDeleteConfirmationId] = useState<
    string | null
  >(null);
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editSubjectInput, setEditSubjectInput] = useState('');
  const [editOriginalSubject, setEditOriginalSubject] = useState('');
  const [editDuration, setEditDuration] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [applySubjectToAll, setApplySubjectToAll] = useState(false);
  const [historySearch, setHistorySearch] = useState('');

  // Timer State with Persistence
  const [timerMode, setTimerMode] = useState<TimerMode>(() => {
    if (typeof localStorage !== 'undefined') {
      return (
        (localStorage.getItem('ratio_timer_mode') as TimerMode) || 'stopwatch'
      );
    }
    return 'stopwatch';
  });

  const [timerSeconds, setTimerSeconds] = useState(() => {
    if (typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem('ratio_timer_seconds');
      return saved ? parseInt(saved, 10) : 0;
    }
    return 0;
  });

  const [countdownInitialMinutes, setCountdownInitialMinutes] = useState(() => {
    if (typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem('ratio_timer_initial');
      return saved ? parseInt(saved, 10) : 30;
    }
    return 30;
  });

  const [timerIsActive, setTimerIsActive] = useState(false); // Always paused on load

  // Espelho de timerSeconds para o efeito do timer ler o valor no instante do
  // "play" sem precisar de timerSeconds nas dependências.
  const timerSecondsRef = useRef(timerSeconds);
  useEffect(() => {
    timerSecondsRef.current = timerSeconds;
  }, [timerSeconds]);

  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const now = new Date();
    const offset = now.getTimezoneOffset();
    const localDate = new Date(now.getTime() - offset * 60 * 1000);
    setSelectedDate(localDate.toISOString().slice(0, 16));
  }, []);

  const toLocalDateTimeInputValue = useCallback((dateValue: string | Date) => {
    const date = dateValue instanceof Date ? dateValue : new Date(dateValue);
    const offset = date.getTimezoneOffset();
    const localDate = new Date(date.getTime() - offset * 60 * 1000);
    return localDate.toISOString().slice(0, 16);
  }, []);

  // Save Timer State to LocalStorage
  // Separado em dois efeitos: os segundos mudam a cada tick, mas modo e
  // duração inicial só mudam por interação — evita 2 gravações extras/segundo.
  useEffect(() => {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('ratio_timer_seconds', timerSeconds.toString());
    }
  }, [timerSeconds]);

  useEffect(() => {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('ratio_timer_mode', timerMode);
      localStorage.setItem(
        'ratio_timer_initial',
        countdownInitialMinutes.toString()
      );
    }
  }, [timerMode, countdownInitialMinutes]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        wrapperRef.current &&
        !wrapperRef.current.contains(event.target as Node)
      ) {
        setShowSuggestions(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [wrapperRef]);

  // Lock Body Scroll (Overscroll) - Mobile Native Feel
  // CORREÇÃO: Força o background do body para esconder a linha branca e bloqueia overscroll
  useEffect(() => {
    document.body.style.overscrollBehaviorY = 'none';
    document.documentElement.style.overscrollBehaviorY = 'none';
    // Define o fundo do body para preto/escuro para evitar o "flash" branco
    document.body.style.backgroundColor = isDarkMode ? '#0a0a0a' : '#f8fafc';

    return () => {
      document.body.style.overscrollBehaviorY = 'auto';
      document.documentElement.style.overscrollBehaviorY = 'auto';
      document.body.style.backgroundColor = '';
    };
  }, [isDarkMode]);

  // Timer Interval Logic
  // Contagem baseada em timestamp (âncora no momento do play): o tempo exibido
  // é derivado do relógio real, então o timer não "perde" segundos quando o
  // navegador/PWA suspende timers em background. Ao voltar para a aba,
  // visibilitychange força a sincronização imediata.
  useEffect(() => {
    if (!timerIsActive) return;
    const anchorTime = Date.now();
    const anchorSeconds = timerSecondsRef.current;

    const tick = () => {
      const elapsed = Math.round((Date.now() - anchorTime) / 1000);
      if (timerMode === 'countdown') {
        const next = anchorSeconds - elapsed;
        if (next <= 0) {
          setTimerIsActive(false);
          triggerHaptic();
          setTimerSeconds(0);
          return;
        }
        setTimerSeconds(next);
      } else {
        setTimerSeconds(anchorSeconds + elapsed);
      }
    };

    const interval = setInterval(tick, 1000);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [timerIsActive, timerMode]);

  // AUTENTICAÇÃO: somente Google (o provedor anônimo está desativado no
  // projeto; sem sessão, o app mostra a tela de login).
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setLoading(false);
      if (u) setAuthError(null);
    });
    return () => unsubscribe();
  }, []);

  // Com a tela de login visível, pré-carrega o iframe de auth para que o
  // clique em "Entrar com Google" abra o popup sem ser bloqueado.
  useEffect(() => {
    if (!loading && !user) preloadAuthPopupResolver();
  }, [loading, user]);

  // CARREGAMENTO DE DADOS (Firestore com Cache Offline)
  useEffect(() => {
    if (!user) return;
    const sessionsRef = collection(
      db,
      'artifacts',
      appId,
      'users',
      user.uid,
      'study_sessions'
    );

    // O onSnapshot do Firebase já implementa o cache inteligente se enableIndexedDbPersistence foi chamado
    const unsubscribe = onSnapshot(
      sessionsRef,
      (snapshot) => {
        const loaded: StudySession[] = [];
        snapshot.docs.forEach((doc) => {
          const data = doc.data();
          const dateStr = data.date;
          if (dateStr && !isNaN(new Date(dateStr).getTime())) {
            loaded.push({
              id: doc.id,
              subject: data.subject || 'Outras',
              durationMinutes: data.durationMinutes || 0,
              date: dateStr,
              timestamp: data.timestamp || new Date(dateStr).getTime(),
            });
          }
        });
        // Ordenação local rápida
        loaded.sort((a, b) => b.timestamp - a.timestamp);
        setSessions(loaded);
      },
      (error) => {
        console.error('Error fetching study sessions:', error);
      }
    );

    return () => unsubscribe();
  }, [user]);

  useEffect(() => {
    if (!user) return;
    const fetchProfile = async () => {
      try {
        const docRef = doc(
          db,
          'artifacts',
          appId,
          'users',
          user.uid,
          'profile',
          'main'
        );
        // getDoc também usa o cache se disponível e a rede estiver offline/lenta
        const docSnap = await getDoc(docRef);
        if (docSnap.exists()) {
          const data = docSnap.data() as UserProfile;
          setProfile((prev) => ({
            ...prev,
            ...data,
            photoUrl: user.photoURL || '',
          }));
          if (data.dailyGoalMinutes)
            setTempGoal(data.dailyGoalMinutes.toString());
        } else {
          setProfile((prev) => ({
            ...prev,
            name: user.displayName?.split(' ')[0] || '',
            surname: user.displayName?.split(' ').slice(1).join(' ') || '',
            photoUrl: user.photoURL || '',
            dailyGoalMinutes: 180,
          }));
        }
      } catch (error) {
        console.error(error);
      }
    };
    fetchProfile();
  }, [user]);

  const filteredSuggestions = useMemo(() => {
    const cleanInput = normalizeString(subjectInput);
    if (!cleanInput) return [];
    const startsWith = FIXED_SUBJECTS.filter((s) =>
      normalizeString(s).startsWith(cleanInput)
    );
    const contains = FIXED_SUBJECTS.filter(
      (s) =>
        normalizeString(s).includes(cleanInput) &&
        !normalizeString(s).startsWith(cleanInput)
    );
    return [...startsWith, ...contains];
  }, [subjectInput]);

  const handleGoogleLogin = useCallback(async () => {
    triggerHaptic();
    const provider = new GoogleAuthProvider();
    try {
      const currentUser = auth.currentUser;
      if (currentUser?.isAnonymous) {
        try {
          await linkWithPopup(currentUser, provider);
          return;
        } catch (e: unknown) {
          const firebaseError = e as { code?: string; message?: string };
          const accountAlreadyExists =
            firebaseError.code === 'auth/credential-already-in-use' ||
            firebaseError.code === 'auth/email-already-in-use';

          if (accountAlreadyExists && sessions.length > 0) {
            setAuthError(
              'Essa conta Google já existe. Para não perder os estudos anônimos deste aparelho, migre esses dados antes de trocar de conta.'
            );
            return;
          }

          if (
            accountAlreadyExists ||
            firebaseError.code === 'auth/provider-already-linked'
          ) {
            await signInWithPopup(auth, provider);
            return;
          }

          throw e;
        }
      }

      await signInWithPopup(auth, provider);
    } catch (e: unknown) {
      console.error('Erro no Google Login:', e);
      const firebaseError = e as { code?: string; message?: string };
      if (firebaseError.code === 'auth/popup-blocked') {
        setAuthError(
          'O navegador bloqueou a janela de login. Toque no botão novamente ou permita pop-ups para este site.'
        );
      } else if (
        firebaseError.code !== 'auth/popup-closed-by-user' &&
        firebaseError.code !== 'auth/cancelled-popup-request'
      ) {
        setAuthError(
          `Erro no login: ${firebaseError.message || 'Erro desconhecido'}`
        );
      }
    }
  }, [sessions.length]);

  const handleLogout = useCallback(() => {
    triggerHaptic();
    signOut(auth);
    setSessions([]);
  }, []);

  const handleAddSession = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setFormError(null);
      if (!user || !subjectInput || !duration || !selectedDate) return;

      const selectedTime = new Date(selectedDate).getTime();
      const now = new Date().getTime();
      if (selectedTime > now) {
        setFormError('Não é possível lançar estudos em datas futuras.');
        return;
      }

      const cleanInput = normalizeString(subjectInput);
      const exactMatch = FIXED_SUBJECTS.find(
        (s) => normalizeString(s) === cleanInput
      );
      if (!exactMatch) {
        setFormError('Disciplina não encontrada.');
        return;
      }

      setIsSubmitting(true);
      triggerHaptic();

      try {
        const d = new Date(selectedDate);
        await addDoc(
          collection(
            db,
            'artifacts',
            appId,
            'users',
            user.uid,
            'study_sessions'
          ),
          {
            subject: exactMatch,
            durationMinutes: parseInt(duration),
            date: d.toISOString(),
            timestamp: d.getTime(),
          }
        );
        setSubjectInput('');
        setDuration('');
        setShowSuggestions(false);
        if (typeof navigator !== 'undefined' && navigator.vibrate)
          navigator.vibrate([30, 50, 30]);
      } catch (e) {
        console.error(e);
      } finally {
        setIsSubmitting(false);
      }
    },
    [user, subjectInput, duration, selectedDate]
  );

  const handleSaveTimerSession = useCallback(async () => {
    setFormError(null);
    if (!user) return;

    const cleanInput = normalizeString(subjectInput);
    const exactMatch = FIXED_SUBJECTS.find(
      (s) => normalizeString(s) === cleanInput
    );

    if (!exactMatch) {
      setFormError('Selecione uma disciplina válida.');
      return;
    }

    let minutesToSave = 0;
    if (timerMode === 'stopwatch') {
      minutesToSave = Math.round(timerSeconds / 60);
    } else {
      const elapsed = countdownInitialMinutes * 60 - timerSeconds;
      minutesToSave = Math.round(elapsed / 60);
    }

    if (minutesToSave <= 0) {
      setFormError('Tempo insuficiente.');
      return;
    }

    setIsSubmitting(true);
    triggerHaptic();

    try {
      const d = new Date();
      await addDoc(
        collection(db, 'artifacts', appId, 'users', user.uid, 'study_sessions'),
        {
          subject: exactMatch,
          durationMinutes: minutesToSave,
          date: d.toISOString(),
          timestamp: d.getTime(),
        }
      );

      setTimerSeconds(0);
      setTimerIsActive(false);
      setSubjectInput('');
      setDuration('');
      setShowSuggestions(false);
      setView('home');
      if (typeof navigator !== 'undefined' && navigator.vibrate)
        navigator.vibrate([30, 50, 30]);
    } catch (e) {
      console.error(e);
      setFormError('Erro ao salvar sessão.');
    } finally {
      setIsSubmitting(false);
    }
  }, [user, subjectInput, timerMode, timerSeconds, countdownInitialMinutes]);

  const handleDeleteSession = useCallback(
    async (id: string) => {
      if (user) {
        triggerHaptic();
        await deleteDoc(
          doc(db, 'artifacts', appId, 'users', user.uid, 'study_sessions', id)
        );
        setDeleteConfirmationId(null);
      }
    },
    [user]
  );

  const handleStartEditSession = useCallback(
    (session: StudySession) => {
      setEditingSessionId(session.id);
      setEditSubjectInput(session.subject);
      setEditOriginalSubject(session.subject);
      setEditDuration(session.durationMinutes.toString());
      setEditDate(toLocalDateTimeInputValue(session.date));
      setEditError(null);
      setApplySubjectToAll(false);
      setDeleteConfirmationId(null);
      triggerHaptic();
    },
    [toLocalDateTimeInputValue]
  );

  const handleCancelEditSession = useCallback(() => {
    setEditingSessionId(null);
    setEditSubjectInput('');
    setEditOriginalSubject('');
    setEditDuration('');
    setEditDate('');
    setEditError(null);
    setApplySubjectToAll(false);
    triggerHaptic();
  }, []);

  const handleSaveEditedSession = useCallback(
    async (id: string) => {
      setEditError(null);
      if (!user) return;

      const cleanInput = normalizeString(editSubjectInput);
      const exactMatch = FIXED_SUBJECTS.find(
        (s) => normalizeString(s) === cleanInput
      );
      if (!exactMatch) {
        setEditError('Disciplina não encontrada.');
        return;
      }

      const minutes = parseInt(editDuration, 10);
      if (!Number.isFinite(minutes) || minutes <= 0) {
        setEditError('Informe uma duração válida.');
        return;
      }

      if (!editDate) {
        setEditError('Informe uma data válida.');
        return;
      }

      const d = new Date(editDate);
      if (Number.isNaN(d.getTime())) {
        setEditError('Informe uma data válida.');
        return;
      }

      if (d.getTime() > Date.now()) {
        setEditError('Não é possível lançar estudos em datas futuras.');
        return;
      }

      triggerHaptic();
      try {
        const sessionRef = doc(
          db,
          'artifacts',
          appId,
          'users',
          user.uid,
          'study_sessions',
          id
        );

        if (applySubjectToAll && editOriginalSubject !== exactMatch) {
          // Exclui a própria sessão editada: ela já recebe o update completo
          // abaixo — evita gravar o mesmo documento duas vezes no batch.
          const matchingSessions = sessions.filter(
            (session) =>
              session.subject === editOriginalSubject && session.id !== id
          );

          // O Firestore aceita no máximo 500 operações por batch; disciplinas
          // com muitas sessões são trocadas em lotes. A sessão editada vai no
          // último lote, então ela só muda depois que as demais já mudaram.
          const BATCH_LIMIT = 450;
          for (
            let start = 0;
            start < matchingSessions.length || start === 0;
            start += BATCH_LIMIT
          ) {
            const batch = writeBatch(db);
            matchingSessions
              .slice(start, start + BATCH_LIMIT)
              .forEach((session) => {
                const targetRef = doc(
                  db,
                  'artifacts',
                  appId,
                  'users',
                  user.uid,
                  'study_sessions',
                  session.id
                );
                batch.update(targetRef, { subject: exactMatch });
              });

            if (start + BATCH_LIMIT >= matchingSessions.length) {
              batch.update(sessionRef, {
                subject: exactMatch,
                durationMinutes: minutes,
                date: d.toISOString(),
                timestamp: d.getTime(),
              });
            }

            await batch.commit();
          }
        } else {
          await updateDoc(sessionRef, {
            subject: exactMatch,
            durationMinutes: minutes,
            date: d.toISOString(),
            timestamp: d.getTime(),
          });
        }

        setEditingSessionId(null);
        setEditSubjectInput('');
        setEditOriginalSubject('');
        setEditDuration('');
        setEditDate('');
        setApplySubjectToAll(false);
      } catch (error) {
        console.error(error);
        setEditError('Erro ao salvar alterações.');
      }
    },
    [
      user,
      editSubjectInput,
      editOriginalSubject,
      editDuration,
      editDate,
      applySubjectToAll,
      sessions,
    ]
  );

  const handleSaveProfile = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!user) return;
      setIsSavingProfile(true);
      triggerHaptic();
      try {
        await setDoc(
          doc(db, 'artifacts', appId, 'users', user.uid, 'profile', 'main'),
          { ...profile, photoUrl: user.photoURL || '' }
        );
      } catch (error) {
        console.error(error);
      } finally {
        setIsSavingProfile(false);
      }
    },
    [user, profile]
  );

  const handleUpdateGoal = useCallback(async () => {
    if (!user) return;
    const newGoal = parseInt(tempGoal) || 180;
    const updatedProfile = { ...profile, dailyGoalMinutes: newGoal };
    setProfile(updatedProfile);
    setIsEditingGoal(false);
    try {
      await setDoc(
        doc(db, 'artifacts', appId, 'users', user.uid, 'profile', 'main'),
        { ...updatedProfile, photoUrl: user.photoURL || '' }
      );
    } catch (error) {
      console.error(error);
    }
  }, [user, tempGoal, profile]);

  const handleViewChange = (newView: ViewState) => {
    if (view !== newView) {
      triggerHaptic();
      setView(newView);
    }
  };

  const handleTimerExit = () => {
    setTimerIsActive(false);
    if (timerMode === 'countdown') {
      setTimerSeconds(countdownInitialMinutes * 60);
    } else {
      setTimerSeconds(0);
    }
    setView('home');
    triggerHaptic();
  };

  const handleTimerStart = () => {
    if (!timerIsActive) {
      if (timerMode === 'countdown' && timerSeconds === 0) {
        setTimerSeconds(countdownInitialMinutes * 60);
      }
      setTimerIsActive(true);
      triggerHaptic();
    } else {
      setTimerIsActive(false);
      triggerHaptic();
    }
  };

  const handleTimerReset = () => {
    setTimerIsActive(false);
    if (timerMode === 'countdown') {
      setTimerSeconds(countdownInitialMinutes * 60);
    } else {
      setTimerSeconds(0);
    }
    triggerHaptic();
  };

  const handleModeToggle = (mode: TimerMode) => {
    setTimerMode(mode);
    setTimerIsActive(false);
    if (mode === 'countdown') {
      setTimerSeconds(countdownInitialMinutes * 60);
    } else {
      setTimerSeconds(0);
    }
    triggerHaptic();
  };

  // --- Statistics Logic ---
  const stats = useMemo(() => {
    const getDaysInMonth = (year: number, month: number) =>
      new Date(year, month + 1, 0).getDate();
    const getFirstDayOfMonth = (year: number, month: number) =>
      new Date(year, month, 1).getDay();

    const totalMinutes = sessions.reduce(
      (acc, curr) => acc + curr.durationMinutes,
      0
    );
    const uniqueDays = new Set(
      sessions.map((s) => new Date(s.date).toDateString())
    ).size;
    const avgMinutesPerDay =
      uniqueDays > 0 ? Math.round(totalMinutes / uniqueDays) : 0;

    const now = new Date();
    const todayStart = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate()
    );

    const todayMinutes = sessions
      .filter((s) => new Date(s.date).toDateString() === now.toDateString())
      .reduce((acc, curr) => acc + curr.durationMinutes, 0);

    const filteredSessions = sessions.filter((s) => {
      const sDate = new Date(s.date);
      if (timeRange === 'day')
        return sDate.toDateString() === now.toDateString();
      const days = getDaysFromRange(timeRange);
      const rangeStart = new Date(todayStart);
      rangeStart.setDate(rangeStart.getDate() - days);
      const sTime = new Date(s.date).getTime();
      // exclui hoje: rangeEnd = todayStart (exclusive)
      return sTime >= rangeStart.getTime() && sTime < todayStart.getTime();
    });
    const rangeMinutes = filteredSessions.reduce(
      (acc, curr) => acc + curr.durationMinutes,
      0
    );
    const selectedRangeDays = getDaysFromRange(timeRange);
    const avgMinutesPerSelectedDay =
      selectedRangeDays > 0 ? Math.round(rangeMinutes / selectedRangeDays) : 0;

    const sessionMap = new Map<string, number>();
    sessions.forEach((s) => {
      const dateObj = new Date(s.date);
      const y = dateObj.getFullYear();
      const m = String(dateObj.getMonth() + 1).padStart(2, '0');
      const day = String(dateObj.getDate()).padStart(2, '0');
      const d = `${y}-${m}-${day}`;
      sessionMap.set(d, (sessionMap.get(d) || 0) + s.durationMinutes);
    });

    const REFERENCE_MINUTES_PER_DAY = profile.dailyGoalMinutes || 180;
    const currentGoalMinutes = getPeriodGoalMinutes(
      selectedRangeDays,
      REFERENCE_MINUTES_PER_DAY
    );
    const goalPercentage =
      currentGoalMinutes > 0
        ? Math.round((rangeMinutes / currentGoalMinutes) * 100)
        : 0;
    const goalDeviation =
      currentGoalMinutes > 0
        ? Math.round(
            ((rangeMinutes - currentGoalMinutes) / currentGoalMinutes) * 100
          )
        : 0;
    const goalRemainingMinutes = Math.max(currentGoalMinutes - rangeMinutes, 0);
    const goalDeltaMinutes = Math.abs(rangeMinutes - currentGoalMinutes);

    if (view !== 'statistics') {
      return {
        totalMinutes,
        avgMinutesPerDay,
        rangeMinutes,
        avgMinutesPerSelectedDay,
        listData: [],
        todayMinutes,
        pieAllData: [],
        pieLegendData: [],
        barChartData: [],
        radarData: [],
        heatmapData: [],
        lineChartData: [],
        comparativeData: [],
        dailyRhythmData: [],
        currentPeriodMinutes: rangeMinutes,
        growthPercent: 0,
        sessionMap,
        getDaysInMonth,
        getFirstDayOfMonth,
        currentGoalMinutes,
        goalRemainingMinutes,
        goalDeltaMinutes,
        filteredCount: filteredSessions.length,
        evolutionReport: [],
        goalPercentage,
        goalDeviation,
        rhythmGoalDeviationPercent: 0,
        rhythmRemainingMinutes: 0,
        rhythmDeltaMinutes: 0,
        accumulatedRemainingMinutes: 0,
        accumulatedDeltaMinutes: 0,
        rhythmDeviationPercent: 0,
        accumulatedDeviationPercent: 0,
      };
    }

    const bySubject: Record<string, number> = {};
    sessions.forEach(
      (s) =>
        (bySubject[s.subject] = (bySubject[s.subject] || 0) + s.durationMinutes)
    );
    const rawData = Object.entries(bySubject).map(([name, value]) => ({
      name,
      value,
      percentage:
        totalMinutes > 0 ? Math.round((value / totalMinutes) * 100) : 0,
      hours: formatDurationDetailed(value),
    }));

    if (sortOrder === 'desc') rawData.sort((a, b) => b.value - a.value);
    else rawData.sort((a, b) => a.value - b.value);

    // Chart Aggregation (15 + 1)
    const chartSortedData = [...rawData].sort((a, b) => b.value - a.value);
    let aggregatedData = [...chartSortedData];
    if (chartSortedData.length > 16) {
      const top15 = chartSortedData.slice(0, 15);
      const others = chartSortedData.slice(15);
      const othersValue = others.reduce((acc, curr) => acc + curr.value, 0);
      const othersPercentage =
        totalMinutes > 0 ? Math.round((othersValue / totalMinutes) * 100) : 0;
      aggregatedData = [
        ...top15,
        {
          name: 'Outras Matérias',
          value: othersValue,
          percentage: othersPercentage,
          hours: formatDurationDetailed(othersValue),
        },
      ];
    }

    const pieAllData = aggregatedData;
    const radarClockwiseRankOrder = [1, 5, 9, 4, 8, 12, 2, 6, 10, 3, 7, 11];
    const radarData = radarClockwiseRankOrder
      .map((rank) => chartSortedData[rank - 1])
      .filter((item): item is (typeof chartSortedData)[number] =>
        Boolean(item)
      );
    const barChartData = aggregatedData;
    const pieLegendData = aggregatedData;

    const calcMinutesInPeriod = (start: Date, end: Date) => {
      const s = start.getTime();
      const e = end.getTime() + 24 * 60 * 60 * 1000;
      return sessions
        .filter((sess) => {
          const t = new Date(sess.date).getTime();
          return t >= s && t < e;
        })
        .reduce((acc, curr) => acc + curr.durationMinutes, 0);
    };

    // Line Chart
    const lineChartData: {
      date: string;
      accumulated: number;
      reference: number;
    }[] = [];
    const lineDaysLimit = getDaysFromRange(lineChartRange);
    const lineReferenceGoal = getPeriodGoalMinutes(
      lineDaysLimit,
      REFERENCE_MINUTES_PER_DAY
    );
    const lineMap = new Map<string, number>();
    // Exclui hoje: começa lineDaysLimit dias atrás, termina em ontem
    const lineStartDate = new Date(todayStart);
    lineStartDate.setDate(lineStartDate.getDate() - lineDaysLimit);
    for (let i = 0; i < lineDaysLimit; i++) {
      const d = new Date(lineStartDate);
      d.setDate(d.getDate() + i);
      // Use local date components to build key (avoids UTC shift)
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      lineMap.set(`${y}-${m}-${day}`, 0);
    }
    sessions.forEach((s) => {
      // Convert ISO string to local date to get correct local day
      const dateObj = new Date(s.date);
      const y = dateObj.getFullYear();
      const m = String(dateObj.getMonth() + 1).padStart(2, '0');
      const day = String(dateObj.getDate()).padStart(2, '0');
      const sDateStr = `${y}-${m}-${day}`;
      if (lineMap.has(sDateStr))
        lineMap.set(sDateStr, (lineMap.get(sDateStr) || 0) + s.durationMinutes);
    });
    let runningTotal = 0;
    Array.from(lineMap.entries())
      .sort()
      .forEach(([isoDate, mins], index) => {
        runningTotal += mins;
        const d = new Date(isoDate);
        const adjustedDate = new Date(
          d.getTime() + d.getTimezoneOffset() * 60000
        );
        lineChartData.push({
          date: adjustedDate.toLocaleDateString('pt-BR', {
            day: '2-digit',
            month: '2-digit',
          }),
          accumulated: runningTotal,
          reference: Math.round(((index + 1) / lineDaysLimit) * lineReferenceGoal),
        });
      });

    // --- Heatmap Data (Specific Year) ---
    // Fix: Use local date string components for keys to avoid UTC shift
    const heatmapData: {
      date: string;
      count: number;
      level: number;
      isGoalMet: boolean;
    }[] = [];

    const startOfYear = new Date(heatmapYear, 0, 1);
    const endOfYear = new Date(heatmapYear, 11, 31);

    for (
      let d = new Date(startOfYear);
      d <= endOfYear;
      d.setDate(d.getDate() + 1)
    ) {
      const year = d.getFullYear();
      const month = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      const dateStr = `${year}-${month}-${day}`;

      const mins = sessionMap.get(dateStr) || 0;
      let level = 0;
      if (mins > 0) level = 1;
      if (mins >= REFERENCE_MINUTES_PER_DAY * 0.33) level = 2;
      if (mins >= REFERENCE_MINUTES_PER_DAY * 0.66) level = 3;
      if (mins >= REFERENCE_MINUTES_PER_DAY) level = 4;
      heatmapData.push({
        date: dateStr,
        count: mins,
        level,
        isGoalMet: mins >= REFERENCE_MINUTES_PER_DAY,
      });
    }

    // Daily Rhythm
    const dailyRhythmData: { date: string; minutes: number; ma: number }[] = [];
    const rhythmDays = getDaysFromRange(dailyRhythmRange);
    const rhythmMap = new Map<string, number>();
    const maWindow = 7;
    // Exclui hoje: termina em ontem
    const rhythmStart = new Date(todayStart);
    rhythmStart.setDate(rhythmStart.getDate() - (rhythmDays + maWindow));
    for (let i = 0; i < rhythmDays + maWindow; i++) {
      const d = new Date(rhythmStart);
      d.setDate(d.getDate() + i);
      // Use local date components to build key (avoids UTC shift)
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      rhythmMap.set(`${y}-${m}-${day}`, 0);
    }
    sessions.forEach((s) => {
      // Convert ISO string to local date to get correct local day
      const dateObj = new Date(s.date);
      const y = dateObj.getFullYear();
      const m = String(dateObj.getMonth() + 1).padStart(2, '0');
      const day = String(dateObj.getDate()).padStart(2, '0');
      const sDateStr = `${y}-${m}-${day}`;
      if (rhythmMap.has(sDateStr))
        rhythmMap.set(
          sDateStr,
          (rhythmMap.get(sDateStr) || 0) + s.durationMinutes
        );
    });
    const rhythmArray = Array.from(rhythmMap.entries()).sort();
    const displayStartIndex = maWindow;
    let rhythmTotalMinutes = 0;
    let rhythmCount = 0;

    for (let i = displayStartIndex; i < rhythmArray.length; i++) {
      const [isoDate, mins] = rhythmArray[i];
      rhythmTotalMinutes += mins;
      rhythmCount++;
      let sum = 0;
      for (let j = 0; j < maWindow; j++) sum += rhythmArray[i - j][1];
      const ma = Math.round(sum / maWindow);
      const d = new Date(isoDate);
      const adjustedDate = new Date(
        d.getTime() + d.getTimezoneOffset() * 60000
      );
      dailyRhythmData.push({
        date: adjustedDate.toLocaleDateString('pt-BR', {
          day: '2-digit',
          month: '2-digit',
        }),
        minutes: mins,
        ma: ma,
      });
    }
    const rhythmAverage =
      rhythmCount > 0 ? rhythmTotalMinutes / rhythmCount : 0;
    // Difference from Goal (180)
    const rhythmDeviationPercent =
      REFERENCE_MINUTES_PER_DAY > 0
        ? Math.round(
            ((rhythmAverage - REFERENCE_MINUTES_PER_DAY) /
              REFERENCE_MINUTES_PER_DAY) *
              100
          )
        : 0;
    // Exclui hoje: end = ontem, start = todayStart - rhythmDays
    const rhythmPeriodEnd = new Date(todayStart);
    rhythmPeriodEnd.setDate(rhythmPeriodEnd.getDate() - 1);
    const rhythmPeriodStart = new Date(todayStart);
    rhythmPeriodStart.setDate(rhythmPeriodStart.getDate() - rhythmDays);
    const rhythmPeriodMinutes = calcMinutesInPeriod(
      rhythmPeriodStart,
      rhythmPeriodEnd
    );
    const rhythmPeriodGoal = getPeriodGoalMinutes(
      rhythmDays,
      REFERENCE_MINUTES_PER_DAY
    );
    const rhythmRemainingMinutes = Math.max(
      rhythmPeriodGoal - rhythmPeriodMinutes,
      0
    );
    const rhythmDeltaMinutes = Math.abs(rhythmPeriodMinutes - rhythmPeriodGoal);
    const rhythmGoalDeviationPercent =
      rhythmPeriodGoal > 0
        ? Math.round(
            ((rhythmPeriodMinutes - rhythmPeriodGoal) / rhythmPeriodGoal) * 100
          )
        : 0;

    // Calculate Evolution Report using the visible summary periods.
    const evolutionReport = STATISTICS_PERIODS.map((period) => {
      const { days } = period;
      const endCurrent = new Date(todayStart);
      const startCurrent = new Date(todayStart);
      if (days === 1) {
        // "Hoje" — inclui hoje
      } else {
        // Exclui hoje: end = ontem, start = todayStart - days
        endCurrent.setDate(endCurrent.getDate() - 1);
        startCurrent.setDate(startCurrent.getDate() - days);
      }

      const currentMins = calcMinutesInPeriod(startCurrent, endCurrent);
      const metaMins = getPeriodGoalMinutes(days, REFERENCE_MINUTES_PER_DAY);

      let percent: number | null = null;
      if (metaMins > 0) {
        percent = Math.round(((currentMins - metaMins) / metaMins) * 100);
      }

      return {
        days,
        label: period.label,
        current: formatDurationDetailed(currentMins),
        prev: formatGoalDuration(metaMins),
        remaining: formatDurationDetailed(Math.max(metaMins - currentMins, 0)),
        currentRaw: currentMins,
        prevRaw: metaMins,
        remainingRaw: Math.max(metaMins - currentMins, 0),
        percent,
        trend: percent !== null ? (percent >= 0 ? 'up' : 'down') : 'neutral',
      };
    });

    // Main header comparison
    const compDays = getDaysFromRange(timeRange);
    let rangeEnd: Date, rangeStart: Date;
    if (timeRange === 'day') {
      rangeEnd = new Date(todayStart);
      rangeStart = new Date(todayStart);
    } else {
      rangeEnd = new Date(todayStart);
      rangeEnd.setDate(rangeEnd.getDate() - 1); // ontem
      rangeStart = new Date(todayStart);
      rangeStart.setDate(rangeStart.getDate() - compDays); // compDays antes de hoje
    }

    const prevRangeEnd = new Date(rangeStart);
    prevRangeEnd.setDate(prevRangeEnd.getDate() - 1);
    const prevRangeStart = new Date(prevRangeEnd);
    if (timeRange !== 'day')
      prevRangeStart.setDate(prevRangeStart.getDate() - compDays + 1);

    const currentPeriodMinutes = calcMinutesInPeriod(rangeStart, rangeEnd);
    const prevPeriodMinutes = calcMinutesInPeriod(prevRangeStart, prevRangeEnd);
    let growthPercent = 0;
    if (prevPeriodMinutes > 0)
      growthPercent = Math.round(
        ((currentPeriodMinutes - prevPeriodMinutes) / prevPeriodMinutes) * 100
      );
    else if (currentPeriodMinutes > 0) growthPercent = 100;

    // Deviation for Accumulated Line Chart
    const totalReference = getPeriodGoalMinutes(
      getDaysFromRange(lineChartRange),
      REFERENCE_MINUTES_PER_DAY
    );
    const accumulatedTotalMins =
      lineChartData.length > 0
        ? lineChartData[lineChartData.length - 1].accumulated
        : 0;
    const accumulatedDeviationPercent =
      totalReference > 0
        ? Math.round(
            ((accumulatedTotalMins - totalReference) / totalReference) * 100
          )
        : 0;
    const accumulatedRemainingMinutes = Math.max(
      totalReference - accumulatedTotalMins,
      0
    );
    const accumulatedDeltaMinutes = Math.abs(
      accumulatedTotalMins - totalReference
    );

    // Data for the NEW Comparative Bar Chart (replacing day of week)
    // Structure: [ {name: '7d', prev: X, current: Y}, ... ]
    const comparativeData = evolutionReport
      .filter((item) => item.days !== 1)
      .map((item) => ({
        name: item.label,
        Atual: item.currentRaw,
        Meta: item.prevRaw,
      }));
    // Removed filter to show axes even without data

    return {
      totalMinutes,
      avgMinutesPerDay,
      rangeMinutes,
      avgMinutesPerSelectedDay,
      listData: rawData,
      todayMinutes,
      pieAllData,
      pieLegendData,
      barChartData,
      radarData,
      heatmapData,
      lineChartData,
      comparativeData,
      dailyRhythmData,
      currentPeriodMinutes,
      growthPercent,
      sessionMap,
      getDaysInMonth,
      getFirstDayOfMonth,
      currentGoalMinutes,
      goalRemainingMinutes,
      goalDeltaMinutes,
      filteredCount: filteredSessions.length,
      evolutionReport,
      goalPercentage,
      goalDeviation,
      rhythmGoalDeviationPercent,
      rhythmRemainingMinutes,
      rhythmDeltaMinutes,
      accumulatedRemainingMinutes,
      accumulatedDeltaMinutes,
      rhythmDeviationPercent,
      accumulatedDeviationPercent,
    };
  }, [
    sessions,
    view,
    timeRange,
    lineChartRange,
    dailyRhythmRange,
    sortOrder,
    heatmapYear,
    profile.dailyGoalMinutes,
  ]);

  const homeInsights = useMemo(() => {
    const now = new Date();
    const todayStart = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate()
    );
    const subjectMinutes = new Map<string, number>();
    sessions.forEach((session) => {
      subjectMinutes.set(
        session.subject,
        (subjectMinutes.get(session.subject) || 0) + session.durationMinutes
      );
    });
    const chartSortedSubjects = Array.from(
      subjectMinutes,
      ([name, minutes]) => ({ name, minutes })
    ).sort((a, b) => b.minutes - a.minutes);
    const topSubjects = chartSortedSubjects.slice(0, 5);

    const minutesByDay = new Map<string, number>();
    sessions.forEach((session) => {
      const key = getLocalDateKey(new Date(session.date));
      minutesByDay.set(key, (minutesByDay.get(key) || 0) + session.durationMinutes);
    });

    const streakCursor = new Date(todayStart);
    if (!minutesByDay.has(getLocalDateKey(streakCursor))) {
      streakCursor.setDate(streakCursor.getDate() - 1);
    }
    let streak = 0;
    while (minutesByDay.has(getLocalDateKey(streakCursor))) {
      streak += 1;
      streakCursor.setDate(streakCursor.getDate() - 1);
    }

    const recentMinutes = Array.from({ length: 8 }, (_, index) => {
      const date = new Date(todayStart);
      date.setDate(date.getDate() - (7 - index));
      return minutesByDay.get(getLocalDateKey(date)) || 0;
    });
    let accumulatedMinutes = 0;
    const recentCumulativeMinutes = recentMinutes.map((minutes) => {
      accumulatedMinutes += minutes;
      return accumulatedMinutes;
    });
    const recentMin = Math.min(...recentCumulativeMinutes);
    const recentMax = Math.max(...recentCumulativeMinutes);
    const recentRange = Math.max(recentMax - recentMin, 1);
    const sparklineCoordinates = recentCumulativeMinutes.map((minutes, index) => {
        const x = (index / (recentMinutes.length - 1)) * 120;
        const y = 58 - ((minutes - recentMin) / recentRange) * 48;
        return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) };
      });
    const sparklinePath = getSmoothSvgPath(sparklineCoordinates);

    return { topSubjects, streak, sparklinePath };
  }, [sessions]);

  // --- Theme Colors (imported from lib/theme.ts) ---
  const THEME = getThemeClasses(isDarkMode);

  const renderCalendar = () => {
    const year = currentMonth.getFullYear();
    const month = currentMonth.getMonth();
    const daysInMonth = stats.getDaysInMonth(year, month);
    const startDay = stats.getFirstDayOfMonth(year, month);
    const days = [];
    for (let i = 0; i < startDay; i++) {
      days.push(<div key={`empty-${i}`} className='h-10 sm:h-12 w-full'></div>);
    }
    for (let d = 1; d <= daysInMonth; d++) {
      // Fix: Construct date string manually to avoid timezone shift issue
      const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(
        d
      ).padStart(2, '0')}`;
      const mins = stats.sessionMap.get(dateStr) || 0;
      const hasData = mins > 0;
      const dailyGoal = profile.dailyGoalMinutes || 180;
      const isGoalMet = mins >= dailyGoal;

      const isSelected =
        selectedCalendarDate.toDateString() ===
        new Date(year, month, d).toDateString();
      const isToday =
        new Date().toDateString() === new Date(year, month, d).toDateString();

      // Determine dot color based on goal status (Light/Dark Yellow)
      let dotColor = 'bg-[#EAB308E6]';
      if (hasData) {
        // #FDE047 is lighter yellow (met), #CA8A04 is darker yellow (not met) - Adjusted for contrast
        dotColor = isGoalMet ? 'bg-[#FDE047E6]' : 'bg-[#CA8A04E6]';
      }

      days.push(
        <button
          key={d}
          onClick={() => {
            setSelectedCalendarDate(new Date(year, month, d));
            triggerHaptic();
          }}
          className={`h-10 w-10 max-[359px]:h-9 max-[359px]:w-9 sm:h-12 sm:w-12 mx-auto flex flex-col items-center justify-center relative rounded-full transition-all active:scale-95 duration-200
            ${
              isSelected
                ? 'bg-gradient-to-br from-[#FDE047E6] to-[#EAB308E6] text-black shadow-md font-bold'
                : `hover:bg-neutral-800 ${
                    isDarkMode
                      ? 'text-neutral-300'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`
            } 
            ${
              isToday && !isSelected
                ? `border border-[#EAB308E6] ${THEME.accentText}`
                : ''
            }`}
        >
          <span className='text-sm font-semibold'>{d}</span>
          {hasData && (
            <span
              className={`w-1.5 h-1.5 rounded-full mt-1 ${
                isSelected ? 'bg-black' : dotColor
              }`}
            ></span>
          )}
        </button>
      );
    }
    return days;
  };

  // Memoizado: sem isso o filtro rodava em todo render do App
  // (inclusive a cada segundo do timer), com new Date() por sessão.
  const selectedDaySessions = useMemo(
    () =>
      sessions.filter(
        (s) =>
          new Date(s.date).toDateString() ===
          selectedCalendarDate.toDateString()
      ),
    [sessions, selectedCalendarDate]
  );
  const selectedDayTotal = useMemo(
    () =>
      selectedDaySessions.reduce((acc, curr) => acc + curr.durationMinutes, 0),
    [selectedDaySessions]
  );

  // Filtro do histórico calculado uma única vez por mudança de busca/sessões
  // (antes era executado duas vezes por render dentro do JSX).
  const filteredHistorySessions = useMemo(() => {
    const term = normalizeString(historySearch);
    if (!term) return sessions;
    return sessions.filter((s) => normalizeString(s.subject).includes(term));
  }, [sessions, historySearch]);
  const dailyGoal = profile.dailyGoalMinutes || 180;
  const selectedDayPercentage =
    dailyGoal > 0 ? Math.round((selectedDayTotal / dailyGoal) * 100) : 0;

  if (loading) {
    return (
      <div
        className={`min-h-screen flex items-center justify-center p-4 ${THEME.bg}`}
      >
        <div className='w-full max-w-md space-y-4'>
          <LoginSkeleton isDarkMode={isDarkMode} />
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div
        className={`min-h-screen flex items-center justify-center p-4 antialiased ${
          isDarkMode ? 'bg-neutral-950' : 'bg-slate-50'
        }`}
        style={{ fontFamily: "'Outfit', sans-serif" }}
      >
        {/* SVG Definition for Login Screen */}
        <svg width='0' height='0' className='absolute block'>
          <defs>
            <linearGradient
              id='gold-gradient'
              x1='0%'
              y1='0%'
              x2='100%'
              y2='100%'
            >
              <stop offset='0%' stopColor='#FDE047E6' />
              <stop offset='100%' stopColor='#EAB308E6' />
            </linearGradient>
          </defs>
        </svg>
        <div
          className={`${
            isDarkMode ? 'bg-neutral-900 border-neutral-800' : 'bg-white'
          } rounded-2xl shadow-xl p-8 max-w-md w-full text-center border`}
        >
          <Activity
            className='h-12 w-12 mx-auto mb-4 animate-pulse'
            style={ICON_HEADER_STYLE}
          />{' '}
          {/* Header style preserved */}
          <h1
            className={`text-4xl font-extrabold ${
              isDarkMode ? 'text-neutral-300' : 'text-slate-900'
            } mb-1`}
          >
            Ratio
          </h1>
          <p className='text-xs uppercase tracking-widest text-[#EAB308E6] font-bold mb-8'>
            Evolução Calculada
          </p>
          <button
            onClick={handleGoogleLogin}
            aria-label='Entrar com Google'
            className={`w-full py-4 px-4 rounded-xl flex items-center justify-center gap-3 transition-transform active:scale-95 shadow-lg ${
              isDarkMode
                ? 'bg-white hover:bg-neutral-200'
                : 'bg-white border border-slate-200 hover:bg-slate-50'
            }`}
          >
            <svg className='w-6 h-6' viewBox='0 0 24 24'>
              <path
                d='M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z'
                fill='#4285F4'
              />
              <path
                d='M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z'
                fill='#34A853'
              />
              <path
                d='M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z'
                fill='#FBBC05'
              />
              <path
                d='M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z'
                fill='#EA4335'
              />
            </svg>
          </button>
          {authError && (
            <div className='mt-4 p-3 bg-red-500/10 border border-red-500/30 rounded-xl text-red-500 text-xs font-bold flex items-center gap-2'>
              <AlertCircle className='h-4 w-4 shrink-0' /> {authError}
            </div>
          )}
        </div>
      </div>
    );
  }

  const isZenMode = view === 'timer';

  return (
    <div
      className={`min-h-screen ${THEME.bg} ${THEME.text} font-sans pb-24 antialiased selection:bg-[#EAB308E6] selection:text-black transition-colors duration-200 ease-in-out`}
      style={{ fontFamily: "'Outfit', sans-serif" }}
    >
      <style>{`
        /* Hide scrollbar for Chrome, Safari and Opera */
        .hide-scrollbar::-webkit-scrollbar {
          display: none;
        }
        /* Hide scrollbar for IE, Edge and Firefox */
        .hide-scrollbar {
          -ms-overflow-style: none;  /* IE and Edge */
          scrollbar-width: none;  /* Firefox */
        }
        /* Bloqueia o 'pull-to-refresh' para comportamento nativo */
        body {
          overscroll-behavior-y: none;
        }
        /* Clarear ícone de calendário no dark mode */
        input[type="datetime-local"]::-webkit-calendar-picker-indicator {
          filter: ${isDarkMode ? 'invert(1) brightness(1.5)' : 'none'};
          cursor: pointer;
        }
      `}</style>

      {/* SVG Definição do Degradê para Ícones - Uniformizado com os botões (Amarelo Claro -> Ouro) */}
      <svg width='0' height='0' className='absolute block'>
        <defs>
          <linearGradient
            id='gold-gradient'
            x1='0%'
            y1='0%'
            x2='100%'
            y2='100%'
          >
            <stop offset='0%' stopColor='#FDE047E6' />
            <stop offset='100%' stopColor='#EAB308E6' />
          </linearGradient>
        </defs>
      </svg>

      {/* Header - HIDDEN IN ZEN MODE */}
      {!isZenMode && (
        <header
          className={
            view === 'home'
              ? 'ratio-home-header'
              : `${
                  isDarkMode
                    ? 'bg-neutral-950/95 border-b border-neutral-800'
                    : 'bg-white/95 border-b border-slate-200'
                } backdrop-blur-sm p-4 sticky top-0 z-20 transition-colors duration-200 ease-in-out`
          }
        >
          <div
            className='max-w-4xl mx-auto flex justify-between items-center'
          >
            <div
              className={`flex items-center ${
                view === 'home' ? 'h-10 gap-2' : 'gap-3'
              }`}
            >
              <Activity
                className={`animate-in fade-in slide-in-from-left-1 duration-300 ${
                  view === 'home' ? 'h-7 w-7' : 'h-6 w-6'
                }`}
                style={ICON_HEADER_STYLE}
              />
              <div>
                <h1
                  className={`font-extrabold tracking-tight leading-none animate-in fade-in slide-in-from-left-1 delay-150 duration-300 fill-mode-backwards ${
                    view === 'home' ? 'text-xl' : 'text-xl'
                  }`}
                >
                  Ratio
                </h1>
                <p
                  className={`uppercase font-bold tracking-wider animate-in fade-in slide-in-from-left-1 delay-300 duration-300 fill-mode-backwards ${TEXT_GRADIENT} ${
                    view === 'home' ? 'text-[9px] mt-0.5' : 'text-[9px]'
                  }`}
                >
                  Evolução Calculada
                </p>
              </div>
            </div>
            <div
              className='flex items-center gap-3 animate-in fade-in delay-500 duration-300 fill-mode-backwards'
            >
              <div
                onClick={() => handleViewChange('profile')}
                className={`${
                  view === 'home' ? 'w-10 h-10' : 'w-8 h-8'
                } rounded-full cursor-pointer shadow-sm active:scale-95 transition-transform mr-1 flex items-center justify-center ${
                  profile.photoUrl
                    ? 'bg-gradient-to-tr from-[#FDE047E6] to-[#B45309E6] p-[1.5px]'
                    : `bg-transparent border border-solid ${
                        isDarkMode ? 'border-neutral-700' : 'border-slate-300'
                      }`
                }`}
              >
                {profile.photoUrl ? (
                  <div
                    className={`w-full h-full rounded-full p-[1.5px] ${
                      isDarkMode ? 'bg-neutral-950' : 'bg-white'
                    }`}
                  >
                    <div className='w-full h-full rounded-full overflow-hidden bg-neutral-200 dark:bg-neutral-800'>
                      {/* width/height explícitos para evitar CLS (Cumulative Layout Shift) */}
                      <img
                        src={profile.photoUrl}
                        alt='Perfil'
                        width={view === 'home' ? 40 : 32}
                        height={view === 'home' ? 40 : 32}
                        loading='eager'
                        className='w-full h-full rounded-full object-cover'
                      />
                    </div>
                  </div>
                ) : (
                  <UserIcon
                    className={`${view === 'home' ? 'w-5 h-5' : 'w-4 h-4'} ${
                      isDarkMode ? 'text-neutral-400' : 'text-neutral-600'
                    }`}
                  />
                )}
              </div>
              <button
                onClick={handleLogout}
                aria-label='Sair da conta'
                className='text-xs bg-neutral-800 hover:bg-neutral-700 text-neutral-300 px-3 py-2 rounded-lg flex gap-1 items-center font-bold transition-all active:scale-95'
              >
                <LogOut
                  className={view === 'home' ? 'h-3.5 w-3.5' : 'h-3 w-3'}
                />
              </button>
            </div>
          </div>
        </header>
      )}

      <main
        className={`max-w-4xl mx-auto ${
          view === 'home' ? 'px-4 pt-2 sm:px-6 sm:pt-3 space-y-7' : 'p-4 space-y-6'
        } ${
          isZenMode
            ? 'h-screen p-0 flex flex-col justify-center overflow-y-auto'
            : ''
        }`}
      >
        {/* === HOME VIEW === */}
        {view === 'home' && (
          <div className='space-y-7 animate-in fade-in slide-in-from-bottom-4 duration-300 ease-out'>
            <section className='space-y-5'>
              <h2 className={`text-xl font-light tracking-tight ${THEME.text}`}>
                Olá,{' '}
                <span className={`font-extrabold ${TEXT_GRADIENT}`}>
                  {profile.name ||
                    user?.displayName?.split(' ')[0] ||
                    'Estudante'}
                </span>
              </h2>

              <div className='ratio-period-switcher px-1 py-[3px] rounded-2xl border border-neutral-800 flex w-full overflow-hidden gap-0.5'>
                {DASHBOARD_PERIODS.map(({ range, label }) => (
                  <button
                    key={range}
                    onClick={() => {
                      setTimeRange(range);
                      triggerHaptic();
                    }}
                    className={`min-w-0 flex-1 px-0.5 py-2 rounded-xl whitespace-nowrap transition-all font-extrabold text-xs ${
                      timeRange === range
                        ? 'bg-gradient-to-br from-[#FDE047E6] to-[#EAB308E6] text-black shadow-md'
                        : `${THEME.textMuted} hover:text-neutral-200`
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </section>

            <section className={`${THEME.card} ratio-home-card px-5 py-3.5 sm:px-6 sm:py-4 rounded-3xl border`}>
              <div className='flex justify-between items-center gap-3 mb-3 max-[359px]:flex-col max-[359px]:items-start'>
                <div className='flex items-center gap-2 min-w-0'>
                  <Trophy className='h-5 w-5 shrink-0' style={ICON_SOLID_STYLE} />
                  <span className={`text-xs font-extrabold ${THEME.textMuted} uppercase`}>
                    Meta
                  </span>
                  {isEditingGoal ? (
                    <div className='flex items-center gap-1'>
                      <input
                        type='number'
                        value={tempGoal}
                        onChange={(e) => setTempGoal(e.target.value)}
                        className='w-16 text-xs p-1.5 rounded-lg bg-neutral-800 border border-neutral-700 outline-none'
                        autoFocus
                      />
                      <button
                        onClick={handleUpdateGoal}
                        aria-label='Salvar meta'
                        className='text-green-500 hover:text-green-400 p-1'
                      >
                        <Check className='h-4 w-4' />
                      </button>
                      <button
                        onClick={() => setIsEditingGoal(false)}
                        aria-label='Cancelar edição da meta'
                        className='text-red-500 hover:text-red-400 p-1'
                      >
                        <X className='h-4 w-4' />
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={() => {
                        setIsEditingGoal(true);
                        setTempGoal((profile.dailyGoalMinutes || 180).toString());
                      }}
                      className={`text-xs font-bold flex items-center gap-1 ${THEME.textMuted}`}
                    >
                      ({formatGoalDuration(stats.currentGoalMinutes)})
                      <Edit2 className='h-4 w-4' />
                    </button>
                  )}
                </div>
                <span
                  className='text-[11.5px] font-extrabold flex items-center gap-1 whitespace-nowrap max-[359px]:self-end'
                  style={getPercentStyle(stats.goalDeviation)}
                >
                  {stats.goalDeviation >= 0 ? '+' : '-'}
                  {formatDurationDetailed(stats.goalDeltaMinutes)}
                  <span className={THEME.textMuted}>•</span>
                  {stats.goalDeviation > 0 ? '+' : ''}
                  {stats.goalDeviation}%
                  {stats.goalDeviation >= 0 ? (
                    <ArrowUp className='h-4 w-4' />
                  ) : (
                    <ArrowDown className='h-4 w-4' />
                  )}
                </span>
              </div>
              <div className='w-full bg-neutral-800 rounded-full h-2 overflow-hidden'>
                <div
                  className='h-full rounded-full transition-all duration-1000 ease-out bg-gradient-to-r from-[#FDE047E6] to-[#EAB308E6] shadow-[0_0_10px_rgba(234,179,8,0.3)]'
                  style={{
                    width: `${Math.min(
                      stats.currentGoalMinutes > 0
                        ? (stats.rangeMinutes / stats.currentGoalMinutes) * 100
                        : 0,
                      100
                    )}%`,
                  }}
                />
              </div>
              <p className={`mt-2 text-xs sm:text-base font-medium ${THEME.textMuted}`}>
                {stats.goalRemainingMinutes > 0 ? (
                  <>
                    Faltam{' '}
                    <strong className='font-extrabold'>
                      {formatDurationDetailed(stats.goalRemainingMinutes)}
                    </strong>{' '}
                    (Você está a{' '}
                    <strong className='font-extrabold'>
                      {Math.max(stats.goalPercentage, 0)}%
                    </strong>{' '}
                    da meta).
                  </>
                ) : (
                  <>
                    Meta Alcançada! (Você está{' '}
                    <strong className='font-extrabold'>
                      {Math.max(stats.goalPercentage - 100, 0)}%
                    </strong>{' '}
                    acima da meta)
                  </>
                )}
              </p>
            </section>

            <section className='grid grid-cols-2 max-[359px]:grid-cols-1 gap-4'>
              <article className={`${THEME.card} ratio-home-card h-[156px] sm:h-[180px] p-5 max-[480px]:p-3 rounded-3xl border relative overflow-hidden`}>
                <div className={`flex items-center gap-2 ${THEME.textMuted}`}>
                  <Clock className='h-5 w-5 max-[480px]:h-4 max-[480px]:w-4' style={ICON_SOLID_STYLE} />
                  <span className='text-sm sm:text-base max-[480px]:text-xs font-extrabold uppercase tracking-wide'>
                    {timeRange === 'day' ? getRangeLabel(timeRange) : 'Média'}
                  </span>
                </div>
                <div
                  className='absolute top-5 right-5 max-[480px]:top-3 max-[480px]:right-3 text-sm max-[480px]:text-xs font-extrabold'
                  style={getPercentStyle(stats.goalPercentage - 100)}
                >
                  {stats.goalPercentage}%
                </div>
                <div className='absolute inset-x-5 max-[480px]:inset-x-3 top-1/2 -translate-y-1/2 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-0'>
                  <div className='min-w-0 whitespace-nowrap text-[clamp(1.25rem,4.8vw,2.25rem)] leading-none font-extrabold tracking-tight text-neutral-300'>
                    {formatDurationDetailed(
                      timeRange === 'day'
                        ? stats.rangeMinutes
                        : stats.avgMinutesPerSelectedDay
                    )}
                  </div>
                  <svg
                    viewBox='0 0 64 64'
                    className='h-[clamp(3.49rem,12.57vw,5.24rem)] w-[clamp(3.49rem,12.57vw,5.24rem)] shrink-0 opacity-80'
                    role='img'
                    aria-label={`Progresso de ${stats.goalPercentage}% da meta`}
                  >
                    <defs>
                      <linearGradient
                        id='home-today-progress-gradient'
                        x1='0%'
                        y1='0%'
                        x2='100%'
                        y2='100%'
                      >
                        <stop offset='0%' stopColor='#FDE047' />
                        <stop offset='100%' stopColor='#EAB308' />
                      </linearGradient>
                    </defs>
                    {[26, 18, 10].map((radius, index) => (
                      <React.Fragment key={radius}>
                        <circle
                          cx='32'
                          cy='32'
                          r={radius}
                          fill='none'
                          stroke='#404040'
                          strokeWidth={index === 0 ? 5 : 4}
                        />
                        <circle
                          cx='32'
                          cy='32'
                          r={radius}
                          fill='none'
                          stroke='url(#home-today-progress-gradient)'
                          strokeWidth={index === 0 ? 5 : 4}
                          strokeLinecap='round'
                          pathLength='100'
                          strokeDasharray={`${Math.min(Math.max(stats.goalPercentage, 0), 100)} 100`}
                          transform='rotate(-90 32 32)'
                        />
                      </React.Fragment>
                    ))}
                  </svg>
                </div>
              </article>

              <article className={`${THEME.card} ratio-home-card h-[156px] sm:h-[180px] p-5 max-[480px]:p-3 rounded-3xl border relative overflow-hidden`}>
                <div className={`flex items-center gap-2 ${THEME.textMuted}`}>
                  <TrendingUp className='h-5 w-5 max-[480px]:h-4 max-[480px]:w-4' style={ICON_SOLID_STYLE} />
                  <span className='text-sm sm:text-base max-[480px]:text-xs font-extrabold uppercase tracking-wide'>
                    Total
                  </span>
                </div>
                <svg
                  viewBox='0 0 120 64'
                  preserveAspectRatio='none'
                  className='absolute inset-x-4 bottom-11 h-20 w-[calc(100%-2rem)] opacity-80'
                  aria-hidden='true'
                >
                  <defs>
                    <linearGradient id='home-total-line' x1='0' y1='0' x2='1' y2='0'>
                      <stop offset='0%' stopColor='#FDE047' />
                      <stop offset='100%' stopColor='#FACC15' />
                    </linearGradient>
                    <linearGradient id='home-sparkline-fill' x1='0' y1='0' x2='0' y2='1'>
                      <stop offset='0%' stopColor='#FDE047' stopOpacity='0.65' />
                      <stop offset='100%' stopColor='#FACC15' stopOpacity='0' />
                    </linearGradient>
                  </defs>
                  <path
                    d={`${homeInsights.sparklinePath} L 120 64 L 0 64 Z`}
                    fill='url(#home-sparkline-fill)'
                  />
                  <path
                    d={homeInsights.sparklinePath}
                    fill='none'
                    stroke='url(#home-total-line)'
                    strokeWidth='3'
                    strokeLinecap='round'
                    strokeLinejoin='round'
                  />
                </svg>
                <div className='absolute z-10 left-5 max-[480px]:left-3 top-1/2 -translate-y-1/2 whitespace-nowrap text-[clamp(1.25rem,4.8vw,2.25rem)] leading-none font-extrabold tracking-tight text-neutral-300'>
                  {formatDurationDetailed(
                    timeRange === 'day' ? stats.totalMinutes : stats.rangeMinutes
                  )}
                </div>
                <div className={`absolute z-10 bottom-4 left-5 right-5 max-[480px]:left-3 max-[480px]:right-3 text-[10px] sm:text-[11px] leading-tight ${THEME.textMuted}`}>
                  <p>
                    Minutos Registrados (
                    {timeRange === 'day' ? 'Hoje' : 'Média'}):{' '}
                    <strong className='font-extrabold'>
                      {formatDurationDetailed(
                        timeRange === 'day'
                          ? stats.rangeMinutes
                          : stats.avgMinutesPerSelectedDay
                      )}
                    </strong>
                    .
                  </p>
                </div>
              </article>
            </section>

            <section className='grid grid-cols-2 max-[359px]:grid-cols-1 gap-4'>
              <article className={`${THEME.card} ratio-home-card h-[156px] sm:h-[180px] p-4 rounded-3xl border overflow-hidden flex flex-col`}>
                <h3 className={`text-sm sm:text-xl leading-tight font-extrabold ${THEME.textMuted}`}>
                  Principais Matérias
                </h3>
                {homeInsights.topSubjects.length > 0 ? (
                  <div
                    className={`mt-2 flex min-h-0 flex-1 flex-col border-t ${
                      isDarkMode
                        ? 'divide-y divide-neutral-800 border-neutral-800'
                        : 'divide-y divide-slate-200 border-slate-200'
                    }`}
                    role='list'
                    aria-label='Cinco matérias com maior tempo registrado'
                  >
                    {homeInsights.topSubjects.map((subject) => (
                      <div
                        key={subject.name}
                        className={`flex min-h-0 flex-1 items-center justify-between gap-2 text-[9px] sm:text-xs font-bold ${THEME.textMuted}`}
                        role='listitem'
                      >
                        <div className='flex min-w-0 items-center gap-1'>
                          <span className='relative -top-px flex h-[14px] w-[14px] shrink-0 items-center justify-center rounded-full bg-[#FACC15E6] sm:h-5 sm:w-5'>
                            <SubjectIcon
                              subject={subject.name}
                              className='h-[7px] w-[7px] sm:h-2.5 sm:w-2.5'
                              color='#0a0a0a'
                            />
                          </span>
                          <span
                            className='truncate text-[9px] sm:text-[13px]'
                            title={subject.name}
                          >
                            {subject.name}
                          </span>
                        </div>
                        <span className='shrink-0'>
                          {formatDurationDetailed(subject.minutes)}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className='flex-1 flex flex-col items-center justify-center text-center px-2'>
                    <Activity className='h-8 w-8 mb-3' style={ICON_SOLID_STYLE} />
                    <p className={`text-sm font-bold ${THEME.textMuted}`}>
                      Registre estudos para ver a distribuição.
                    </p>
                  </div>
                )}
              </article>

              <article className={`${THEME.card} ratio-home-card h-[156px] sm:h-[180px] p-6 rounded-3xl border relative`}>
                <div className='flex items-center justify-between gap-3'>
                  <h3 className={`relative top-[2px] text-[16px] sm:text-[22px] leading-tight font-extrabold ${THEME.textMuted}`}>
                    Sequência
                  </h3>
                  <Flame className='h-7 w-7 shrink-0' style={ICON_SOLID_STYLE} />
                </div>
                <p className={`mt-5 flex items-center gap-1 font-extrabold ${THEME.text}`}>
                  <span className='text-4xl'>{homeInsights.streak}</span>
                  <span className='text-xs'>dias</span>
                </p>
                <p className={`mt-3 text-[10px] sm:text-base font-medium ${THEME.textMuted}`}>
                  {homeInsights.streak > 0
                    ? 'Mantenha a consistência!'
                    : 'Comece sua sequência hoje!'}
                </p>
              </article>
            </section>

            <section className={`${THEME.card} p-6 rounded-2xl border shadow-sm`}>
              <h2 className={`text-lg font-bold mb-6 flex items-center gap-2 ${THEME.text}`}>
                <Plus className='h-5 w-5 bg-gradient-to-br from-[#FDE047E6] to-[#EAB308E6] text-black rounded-full p-1 shadow-sm' />
                Registrar Estudo
              </h2>
              <form onSubmit={handleAddSession} className='flex flex-col gap-4'>
                <div className='grid grid-cols-1 md:grid-cols-2 gap-4'>
                  <div className='col-span-1 md:col-span-2 relative' ref={wrapperRef}>
                    <label className={`block text-xs font-bold ${THEME.textMuted} uppercase mb-2`}>
                      Disciplina
                    </label>
                    <div className='relative'>
                      <input
                        type='text'
                        value={subjectInput}
                        onChange={(e) => {
                          setSubjectInput(e.target.value);
                          setShowSuggestions(true);
                          setFormError(null);
                        }}
                        onFocus={() => setShowSuggestions(true)}
                        placeholder='Pesquise...'
                        className={`w-full rounded-xl border p-4 pl-12 outline-none font-medium transition-all ${THEME.input} focus:border-[#EAB308E6] ${
                          formError ? 'border-red-500' : ''
                        }`}
                        required
                      />
                      <Search className={`h-5 w-5 absolute left-4 top-4 ${THEME.textMuted}`} />
                    </div>
                    {formError && (
                      <div className='mt-2 text-xs text-red-500 flex items-center gap-1'>
                        <AlertCircle className='h-3 w-3' />
                        {formError}
                      </div>
                    )}
                    {showSuggestions &&
                      subjectInput &&
                      filteredSuggestions.length > 0 && (
                        <div
                          className={`absolute z-50 w-full mt-2 rounded-xl shadow-2xl border max-h-60 overflow-y-auto ${
                            isDarkMode
                              ? 'bg-neutral-900 border-neutral-800'
                              : 'bg-white border-slate-200'
                          }`}
                        >
                          {filteredSuggestions.map((subject, index) => (
                            <div
                              key={index}
                              onClick={() => {
                                setSubjectInput(subject);
                                setShowSuggestions(false);
                                setFormError(null);
                                triggerHaptic();
                              }}
                              className={`px-4 py-3 cursor-pointer text-sm border-b last:border-0 font-medium ${
                                isDarkMode
                                  ? 'border-neutral-800 hover:bg-neutral-800 text-neutral-200'
                                  : 'border-slate-100 hover:bg-slate-50 text-slate-700'
                              }`}
                            >
                              {subject}
                            </div>
                          ))}
                        </div>
                      )}
                  </div>
                </div>

                <div className='grid grid-cols-2 gap-4 items-end'>
                  <div className='min-w-0'>
                    <label className={`block text-xs font-bold ${THEME.textMuted} uppercase mb-2`}>
                      Data
                    </label>
                    <div
                      className={`relative w-full min-w-0 rounded-xl border focus-within:border-[#EAB308E6] ${THEME.input}`}
                    >
                      <div
                        aria-hidden='true'
                        className='pointer-events-none flex items-center gap-1 p-4 text-[15px] font-medium'
                      >
                        <span>
                          {selectedDate
                            ? selectedDate
                                .slice(0, 10)
                                .split('-')
                                .reverse()
                                .join('/')
                            : ''}
                        </span>
                        <ChevronDown className='h-4 w-4 shrink-0' />
                      </div>
                      <input
                        type='datetime-local'
                        value={selectedDate}
                        onChange={(e) => setSelectedDate(e.target.value)}
                        onClick={(e) => e.currentTarget.showPicker?.()}
                        className='absolute inset-0 h-full w-full cursor-pointer opacity-0'
                        aria-label='Data e horário'
                        required
                      />
                    </div>
                  </div>

                  <div className='min-w-0'>
                    <label className={`block text-xs font-bold ${THEME.textMuted} uppercase mb-2`}>
                      Minutos
                    </label>
                    <input
                      type='number'
                      value={duration}
                      onChange={(e) => setDuration(e.target.value)}
                      placeholder='45'
                      className={`w-full min-w-0 rounded-xl border p-4 outline-none text-[15px] font-medium focus:border-[#EAB308E6] ${THEME.input}`}
                      required
                    />
                  </div>
                </div>

                <button
                  type='submit'
                  disabled={isSubmitting}
                  className='w-full bg-gradient-to-br from-[#FDE047E6] to-[#EAB308E6] hover:to-[#CA8A04E6] text-black font-bold py-4 px-4 rounded-xl shadow-lg transition-transform active:scale-95'
                >
                  {isSubmitting ? '...' : 'Salvar'}
                </button>
              </form>
            </section>
          </div>
        )}

        {/* === TIMER VIEW (ZEN MODE) === */}
        {view === 'timer' && (
          <div
            className={`fixed inset-0 z-[60] flex flex-col ${
              isDarkMode ? 'bg-neutral-950' : 'bg-slate-50'
            } animate-in fade-in zoom-in duration-300`}
          >
            {/* ZEN BACKGROUND */}
            {isDarkMode && (
              <div className='absolute inset-0 bg-gradient-to-b from-neutral-900 to-black pointer-events-none'></div>
            )}

            {/* TOP BAR: EXIT & TABS */}
            <div className='relative z-[70] flex justify-between items-start p-6'>
              {/* TABS (Top Left) - Icons Only - MINIMALIST UPDATE */}
              <div className='flex gap-4'>
                <button
                  onClick={() => handleModeToggle('stopwatch')}
                  className={`p-3 transition-all ${
                    timerMode === 'stopwatch'
                      ? 'text-[#EAB308E6] scale-110'
                      : 'text-neutral-500 hover:text-neutral-400'
                  }`}
                  title='Cronômetro'
                >
                  <Timer className='h-6 w-6' />
                </button>
                <button
                  onClick={() => handleModeToggle('countdown')}
                  className={`p-3 transition-all ${
                    timerMode === 'countdown'
                      ? 'text-[#EAB308E6] scale-110'
                      : 'text-neutral-500 hover:text-neutral-400'
                  }`}
                  title='Pomodoro'
                >
                  <Hourglass className='h-6 w-6' />
                </button>
              </div>

              {/* EXIT BUTTON (Z-INDEX FIX) - UPDATED TO FORCE CLOSE */}
              <button
                onClick={handleTimerExit}
                className={`p-2 rounded-full transition-colors z-[80] cursor-pointer ${
                  isDarkMode
                    ? 'bg-neutral-900 text-neutral-400 hover:text-neutral-300 hover:bg-neutral-800'
                    : 'bg-slate-200 text-slate-500 hover:bg-slate-300'
                }`}
              >
                <X className='h-6 w-6' />
              </button>
            </div>

            {/* MAIN CONTENT CENTERED */}
            {/* Added pb-20 for mobile visual balance (Circle Up) and overflow-auto for desktop fixes */}
            <div className='relative z-10 flex-1 flex flex-col items-center justify-center p-6 pb-20 w-full overflow-y-auto'>
              {/* CIRCULAR TIMER */}
              <div className='relative mb-8 flex-shrink-0'>
                {/* SVG Circle - Precise ViewBox for Calculation */}
                <svg
                  className='w-64 h-64 sm:w-72 sm:h-72'
                  viewBox='0 0 100 100'
                >
                  {/* Background Circle */}
                  <circle
                    cx='50'
                    cy='50'
                    r='45'
                    stroke={isDarkMode ? '#262626' : '#e2e8f0'}
                    strokeWidth='2'
                    fill='transparent'
                  />

                  {timerMode === 'stopwatch' ? (
                    // STOPWATCH: Trail fills up + Ball at tip
                    <>
                      <defs>
                        <linearGradient
                          id='gold-gradient-def'
                          x1='0%'
                          y1='0%'
                          x2='100%'
                          y2='100%'
                        >
                          <stop offset='0%' stopColor='#FDE047E6' />
                          <stop offset='100%' stopColor='#EAB308E6' />
                        </linearGradient>
                      </defs>
                      {/* Yellow Gradient Trail */}
                      <circle
                        cx='50'
                        cy='50'
                        r='45'
                        stroke='url(#gold-gradient-def)'
                        strokeWidth='2'
                        fill='transparent'
                        strokeDasharray={2 * Math.PI * 45} // ~282.74
                        // Rotate -90deg to start top
                        transform='rotate(-90 50 50)'
                        strokeDashoffset={
                          282.74 * (1 - (timerSeconds % 60) / 60)
                        }
                        className='transition-all duration-1000 ease-linear'
                        strokeLinecap='round'
                      />
                      {/* Ball at Tip */}
                      <circle
                        cx={
                          50 +
                          45 *
                            Math.cos(
                              (((timerSeconds % 60) / 60) * 360 - 90) *
                                (Math.PI / 180)
                            )
                        }
                        cy={
                          50 +
                          45 *
                            Math.sin(
                              (((timerSeconds % 60) / 60) * 360 - 90) *
                                (Math.PI / 180)
                            )
                        }
                        r='2'
                        fill='#EAB308E6'
                        className='transition-all duration-1000 ease-linear shadow-lg'
                      />
                    </>
                  ) : (
                    // POMODORO: Full yellow circle unfilling to reveal grey + Ball at tip
                    <>
                      <defs>
                        <linearGradient
                          id='gold-gradient-def'
                          x1='0%'
                          y1='0%'
                          x2='100%'
                          y2='100%'
                        >
                          <stop offset='0%' stopColor='#FDE047E6' />
                          <stop offset='100%' stopColor='#EAB308E6' />
                        </linearGradient>
                      </defs>
                      <circle
                        cx='50'
                        cy='50'
                        r='45'
                        stroke='url(#gold-gradient-def)'
                        strokeWidth='2'
                        fill='transparent'
                        strokeDasharray={2 * Math.PI * 45} // ~282.74
                        transform='rotate(-90 50 50)'
                        // Start full (0 offset). As time goes down, offset increases to max.
                        strokeDashoffset={
                          282.74 *
                          (1 - timerSeconds / (countdownInitialMinutes * 60))
                        }
                        className='transition-all duration-1000 ease-linear'
                        strokeLinecap='round'
                      />
                      {/* Ball at Tip for Pomodoro */}
                      <circle
                        cx={
                          50 +
                          45 *
                            Math.cos(
                              ((timerSeconds / (countdownInitialMinutes * 60)) *
                                360 -
                                90) *
                                (Math.PI / 180)
                            )
                        }
                        cy={
                          50 +
                          45 *
                            Math.sin(
                              ((timerSeconds / (countdownInitialMinutes * 60)) *
                                360 -
                                90) *
                                (Math.PI / 180)
                            )
                        }
                        r='2'
                        fill='#EAB308E6'
                        className='transition-all duration-1000 ease-linear shadow-lg'
                      />
                    </>
                  )}
                </svg>

                {/* Time Display centered in circle */}
                <div className='absolute inset-0 flex flex-col items-center justify-center'>
                  {/* Power Format: MM:SS (Superscript) */}
                  <div
                    className={`flex items-start justify-center font-bold tabular-nums tracking-tight ${THEME.text}`}
                  >
                    <span className='text-6xl sm:text-7xl'>
                      {formatTimeComponents(timerSeconds).main}
                    </span>
                    <span className='text-xl sm:text-2xl mt-1 sm:mt-2 text-[#EAB308E6]'>
                      {formatTimeComponents(timerSeconds).super}
                    </span>
                  </div>

                  {timerMode === 'countdown' && !timerIsActive && (
                    <div className='flex items-center gap-4 mt-4'>
                      <button
                        onClick={() => {
                          setCountdownInitialMinutes((m) => Math.max(5, m - 5));
                          setTimerSeconds(
                            Math.max(5, countdownInitialMinutes - 5) * 60
                          );
                        }}
                        className={`p-2 rounded-full ${
                          isDarkMode
                            ? 'bg-neutral-800 hover:bg-neutral-700 text-neutral-300'
                            : 'bg-slate-200 hover:bg-slate-300 text-slate-700'
                        }`}
                      >
                        <ArrowDown className='h-4 w-4' />
                      </button>
                      <span className='text-xl font-bold text-[#EAB308E6]'>
                        {countdownInitialMinutes}m
                      </span>
                      <button
                        onClick={() => {
                          setCountdownInitialMinutes((m) => m + 5);
                          setTimerSeconds((countdownInitialMinutes + 5) * 60);
                        }}
                        className={`p-2 rounded-full ${
                          isDarkMode
                            ? 'bg-neutral-800 hover:bg-neutral-700 text-neutral-300'
                            : 'bg-slate-200 hover:bg-slate-300 text-slate-700'
                        }`}
                      >
                        <ArrowUp className='h-4 w-4' />
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* CONTROLS (Small & Minimalist) */}
              <div className='flex items-center gap-6 mb-8 flex-shrink-0'>
                <button
                  onClick={handleTimerReset}
                  aria-label='Resetar cronômetro'
                  className={`p-3 rounded-full transition-all active:scale-95 ${
                    isDarkMode
                      ? 'text-neutral-500 hover:text-neutral-300 hover:bg-neutral-800'
                      : 'text-slate-400 hover:text-slate-700 hover:bg-slate-200'
                  }`}
                  title='Resetar'
                >
                  <RotateCcw className='h-5 w-5' />
                </button>

                {/* Minimalist Play/Pause Button - Thin ring */}
                <button
                  onClick={handleTimerStart}
                  aria-label={
                    timerIsActive ? 'Pausar cronômetro' : 'Iniciar cronômetro'
                  }
                  className={`w-16 h-16 rounded-full flex items-center justify-center transition-all active:scale-95 border ${
                    timerIsActive
                      ? 'border-red-500/50 text-red-500 hover:bg-red-500/10'
                      : `border-neutral-600 ${
                          isDarkMode
                            ? 'text-neutral-300 hover:border-neutral-300 hover:bg-neutral-300/5'
                            : 'text-slate-700 border-slate-300 hover:border-slate-500 hover:bg-slate-100'
                        }`
                  }`}
                >
                  {timerIsActive ? (
                    <Pause className='h-6 w-6 fill-current' />
                  ) : (
                    <Play className='h-6 w-6 fill-current ml-1' />
                  )}
                </button>
              </div>

              {/* SUBJECT SELECTOR (Centralized Below Clock) - Ensure Visibility on Desktop */}
              <div className='w-full max-w-sm mb-6 relative group z-30 flex-shrink-0'>
                <input
                  type='text'
                  value={subjectInput}
                  onChange={(e) => {
                    setSubjectInput(e.target.value);
                    setShowSuggestions(true);
                    setFormError(null);
                  }}
                  onFocus={() => setShowSuggestions(true)}
                  placeholder='Selecione a disciplina...'
                  className={`w-full text-sm rounded-xl py-3 pl-10 pr-4 outline-none focus:border-[#EAB308E6] transition-all text-center shadow-lg backdrop-blur-sm ${
                    isDarkMode
                      ? 'bg-neutral-900/80 border border-neutral-800 text-neutral-300 placeholder-neutral-600 focus:bg-neutral-900'
                      : 'bg-white/80 border border-slate-200 text-slate-800 placeholder-slate-400 focus:bg-white'
                  }`}
                />
                <Search
                  className={`h-4 w-4 absolute left-3 top-3.5 group-focus-within:text-[#EAB308E6] transition-colors ${
                    isDarkMode ? 'text-neutral-500' : 'text-slate-400'
                  }`}
                />

                {/* Suggestions Dropdown (Upwards) */}
                {showSuggestions &&
                  subjectInput &&
                  filteredSuggestions.length > 0 && (
                    <div
                      className={`absolute bottom-full mb-2 left-0 right-0 w-full max-h-48 overflow-y-auto rounded-xl shadow-2xl z-40 ${
                        isDarkMode
                          ? 'bg-neutral-900 border border-neutral-800'
                          : 'bg-white border border-slate-200'
                      }`}
                    >
                      {filteredSuggestions.map((s, i) => (
                        <div
                          key={i}
                          onClick={() => {
                            setSubjectInput(s);
                            setShowSuggestions(false);
                            setFormError(null);
                            triggerHaptic();
                          }}
                          className={`px-4 py-3 cursor-pointer text-xs border-b last:border-0 font-medium text-center ${
                            isDarkMode
                              ? 'border-neutral-800 text-neutral-300 hover:bg-neutral-800 hover:text-neutral-300'
                              : 'border-slate-100 text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                          }`}
                        >
                          {s}
                        </div>
                      ))}
                    </div>
                  )}
              </div>

              {/* SAVE BUTTON (Prominent) */}
              <button
                onClick={handleSaveTimerSession}
                disabled={
                  isSubmitting ||
                  (timerMode === 'stopwatch' && timerSeconds === 0) ||
                  (timerMode === 'countdown' &&
                    timerSeconds === countdownInitialMinutes * 60)
                }
                className='w-full max-w-sm bg-gradient-to-br from-[#FDE047E6] to-[#EAB308E6] hover:to-[#CA8A04E6] text-black font-bold py-4 px-6 rounded-2xl shadow-[0_0_20px_rgba(234,179,8,0.2)] transition-transform active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 flex-shrink-0'
              >
                <Save className='h-5 w-5' /> SALVAR SESSÃO
              </button>

              {/* ERROR MESSAGE */}
              {formError && (
                <div className='mt-4 text-sm text-red-500 flex items-center gap-1 font-bold animate-pulse'>
                  <AlertCircle className='h-4 w-4' />
                  {formError}
                </div>
              )}
            </div>
          </div>
        )}

        {/* === STATISTICS VIEW (LAZY LOADED) === */}
        {view === 'statistics' && (
          <Suspense fallback={<StatisticsSkeleton isDarkMode={isDarkMode} />}>
            <StatisticsView
              isDarkMode={isDarkMode}
              stats={stats}
              THEME={THEME}
              heatmapYear={heatmapYear}
              setHeatmapYear={setHeatmapYear}
              lineChartRange={lineChartRange}
              setLineChartRange={setLineChartRange}
              dailyRhythmRange={dailyRhythmRange}
              setDailyRhythmRange={setDailyRhythmRange}
              sortOrder={sortOrder}
              setSortOrder={setSortOrder}
              chartType={chartType}
              setChartType={setChartType}
            />
          </Suspense>
        )}

        {/* === CALENDAR VIEW === */}
        {view === 'calendar' && (
          <div className='space-y-6 animate-in fade-in duration-300'>
            <div className={`${THEME.card} p-6 rounded-2xl border shadow-sm`}>
              <div className='flex justify-between items-center mb-6'>
                <h2
                  className={`text-[17px] font-bold ${THEME.text} capitalize`}
                >
                  {currentMonth.toLocaleDateString('pt-BR', {
                    month: 'long',
                    year: 'numeric',
                  })}
                </h2>
                <div className='flex gap-2'>
                  <button
                    onClick={() => {
                      setCurrentMonth(
                        new Date(
                          currentMonth.getFullYear(),
                          currentMonth.getMonth() - 1,
                          1
                        )
                      );
                      triggerHaptic();
                    }}
                    aria-label='Mês anterior'
                    className={`p-2 rounded-full ${THEME.textMuted} hover:bg-neutral-800`}
                  >
                    <ChevronLeft className='h-5 w-5' />
                  </button>
                  <button
                    onClick={() => {
                      setCurrentMonth(
                        new Date(
                          currentMonth.getFullYear(),
                          currentMonth.getMonth() + 1,
                          1
                        )
                      );
                      triggerHaptic();
                    }}
                    aria-label='Próximo mês'
                    className={`p-2 rounded-full ${THEME.textMuted} hover:bg-neutral-800`}
                  >
                    <ChevronRight className='h-5 w-5' />
                  </button>
                </div>
              </div>
              <div className='grid grid-cols-7 mb-2 text-center'>
                {['D', 'S', 'T', 'Q', 'Q', 'S', 'S'].map((day, i) => (
                  <div
                    key={i}
                    className={`text-[9px] font-bold ${THEME.textMuted} py-2`}
                  >
                    {day}
                  </div>
                ))}
              </div>
              <div className='grid grid-cols-7 gap-1'>{renderCalendar()}</div>
            </div>
            <div className={`${THEME.card} p-6 rounded-2xl border shadow-sm`}>
              <div
                className={`flex items-center justify-between mb-4 border-b pb-4 ${
                  isDarkMode ? 'border-neutral-800' : 'border-slate-100'
                }`}
              >
                <div>
                  <div className='flex items-center gap-1.5'>
                    <CalendarDays
                      className={`relative -top-0.5 h-[18px] w-[18px] shrink-0 ${THEME.textMuted}`}
                    />
                    <h3 className={`text-[15px] font-bold ${THEME.text}`}>
                      {selectedCalendarDate.toLocaleDateString('pt-BR', {
                        weekday: 'long',
                        day: 'numeric',
                        month: 'long',
                      })}
                    </h3>
                  </div>
                  <div className='flex items-center gap-2'>
                    <p className={`text-xs ${THEME.textMuted} font-medium`}>
                      Resumo do dia
                    </p>
                    {/* Percentage Moved Next to Title - INLINE */}
                    <div
                      className='text-[12.5px] font-bold'
                      style={getPercentStyle(selectedDayPercentage - 100)}
                    >
                      {selectedDayPercentage}%
                    </div>
                  </div>
                </div>
                <div className='text-right'>
                  {/* Animação sutil no número total do dia */}
                  <div className='text-xl font-bold text-[#EAB308E6] animate-in fade-in slide-in-from-bottom-1 duration-500'>
                    {formatDurationDetailed(selectedDayTotal)}
                  </div>
                  <span className={`text-xs ${THEME.textMuted} font-bold`}>
                    Total Estudado
                  </span>
                </div>
              </div>
              {selectedDaySessions.length === 0 ? (
                <div className={`text-center py-8 ${THEME.textMuted} text-sm`}>
                  <p>Nenhum estudo registrado neste dia.</p>
                </div>
              ) : (
                <div className='space-y-0'>
                  {selectedDaySessions.map((session, index) => (
                    <div
                      key={session.id}
                      className={`flex items-center justify-between py-3 ${
                        index < selectedDaySessions.length - 1
                          ? `border-b ${
                              isDarkMode
                                ? 'border-neutral-800'
                                : 'border-slate-200'
                            }`
                          : ''
                      }`}
                    >
                      <div className='flex items-center gap-2'>
                        <span className='relative -top-px flex h-[32px] w-[32px] shrink-0 items-center justify-center rounded-full bg-[#FACC15E6]'>
                          <SubjectIcon
                            subject={session.subject}
                            className='h-[16px] w-[16px]'
                            color='#0a0a0a'
                          />
                        </span>
                        <div>
                          <h4 className={`font-semibold ${THEME.text} text-sm`}>
                            {session.subject}
                          </h4>
                          <p
                            className={`text-[11px] ${THEME.textMuted} flex items-center gap-1 mt-1 font-medium`}
                          >
                            <History className='h-3 w-3' />{' '}
                            {new Date(session.date).toLocaleTimeString('pt-BR', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </p>
                        </div>
                      </div>
                      <span
                        className={`px-2 py-1 rounded text-xs font-bold ${
                          isDarkMode
                            ? 'bg-neutral-800 text-neutral-300'
                            : 'bg-white border text-slate-600'
                        }`}
                      >
                        {formatDurationDetailed(session.durationMinutes)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* === HISTORY VIEW === */}
        {view === 'history' && (
          <div
            className={`${THEME.card} rounded-2xl border overflow-hidden shadow-sm animate-in fade-in duration-300`}
          >
            {sessions.length === 0 ? (
              <div className={`p-12 text-center ${THEME.textMuted}`}>
                <p>Histórico vazio.</p>
              </div>
            ) : (
              <div
                className={`divide-y ${
                  isDarkMode ? 'divide-neutral-800' : 'divide-slate-100'
                }`}
              >
                <div className='p-3'>
                  <input
                    type='text'
                    placeholder='Buscar disciplina...'
                    value={historySearch}
                    onChange={(e) => setHistorySearch(e.target.value)}
                    className={`w-full rounded-xl border px-3 py-2 outline-none text-sm font-medium focus:border-[#EAB308E6] ${THEME.input}`}
                  />
                </div>
                {filteredHistorySessions.length === 0 && historySearch ? (
                  <div className={`p-8 text-center text-sm ${THEME.textMuted}`}>
                    Nenhuma sessão encontrada para "{historySearch}".
                  </div>
                ) : null}
                {filteredHistorySessions.map((session) => (
                  <div
                    key={session.id}
                    className={`p-4 transition group ${
                      isDarkMode ? 'hover:bg-neutral-900' : 'hover:bg-slate-50'
                    }`}
                  >
                    {editingSessionId === session.id ? (
                      <div className='space-y-3'>
                        <div className='grid grid-cols-1 md:grid-cols-5 gap-3'>
                          <div className='md:col-span-2'>
                            <label
                              className={`block text-[10px] font-bold uppercase mb-1 ${THEME.textMuted}`}
                            >
                              Disciplina
                            </label>
                            <input
                              type='text'
                              list='edit-subjects'
                              value={editSubjectInput}
                              onChange={(e) => {
                                setEditSubjectInput(e.target.value);
                                setEditError(null);
                              }}
                              className={`w-full rounded-xl border p-3 outline-none text-sm font-medium focus:border-[#EAB308E6] ${THEME.input}`}
                            />
                          </div>
                          <div className='md:col-span-2'>
                            <label
                              className={`block text-[10px] font-bold uppercase mb-1 ${THEME.textMuted}`}
                            >
                              Data
                            </label>
                            <input
                              type='datetime-local'
                              value={editDate}
                              onChange={(e) => {
                                setEditDate(e.target.value);
                                setEditError(null);
                              }}
                              className={`w-full rounded-xl border p-3 outline-none text-sm font-medium focus:border-[#EAB308E6] ${THEME.input}`}
                            />
                          </div>
                          <div>
                            <label
                              className={`block text-[10px] font-bold uppercase mb-1 ${THEME.textMuted}`}
                            >
                              Minutos
                            </label>
                            <input
                              type='number'
                              min='1'
                              value={editDuration}
                              onChange={(e) => {
                                setEditDuration(e.target.value);
                                setEditError(null);
                              }}
                              className={`w-full rounded-xl border p-3 outline-none text-sm font-medium focus:border-[#EAB308E6] ${THEME.input}`}
                            />
                          </div>
                        </div>
                        <datalist id='edit-subjects'>
                          {FIXED_SUBJECTS.map((subject) => (
                            <option key={subject} value={subject} />
                          ))}
                        </datalist>
                        <label
                          className={`flex items-start gap-2 rounded-xl border p-3 text-xs font-bold cursor-pointer ${
                            isDarkMode
                              ? 'border-neutral-800 bg-neutral-900/60 text-neutral-300'
                              : 'border-slate-200 bg-slate-50 text-slate-600'
                          }`}
                        >
                          <input
                            type='checkbox'
                            checked={applySubjectToAll}
                            onChange={(e) =>
                              setApplySubjectToAll(e.target.checked)
                            }
                            disabled={editOriginalSubject === editSubjectInput}
                            className='mt-0.5 accent-[#EAB308E6]'
                          />
                          <span>
                            Aplicar troca de disciplina a todas as sessões de{' '}
                            <span className='text-[#EAB308E6]'>
                              {editOriginalSubject}
                            </span>
                          </span>
                        </label>
                        {editError && (
                          <div className='text-xs text-red-500 flex items-center gap-1 font-bold'>
                            <AlertCircle className='h-3 w-3' />
                            {editError}
                          </div>
                        )}
                        <div className='flex justify-end gap-2'>
                          <button
                            onClick={handleCancelEditSession}
                            className={`px-3 py-2 rounded-lg text-xs font-bold border ${
                              isDarkMode
                                ? 'border-neutral-700 text-neutral-300 hover:bg-neutral-800'
                                : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                            }`}
                          >
                            Cancelar
                          </button>
                          <button
                            onClick={() => handleSaveEditedSession(session.id)}
                            className='px-3 py-2 rounded-lg text-xs font-bold bg-gradient-to-br from-[#FDE047E6] to-[#EAB308E6] text-black'
                          >
                            Salvar
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className='flex items-center justify-between'>
                        <div className='flex flex-1 min-w-0 items-center gap-2 pr-4'>
                          <span className='relative -top-px flex h-[32px] w-[32px] shrink-0 items-center justify-center rounded-full bg-[#FACC15E6]'>
                            <SubjectIcon
                              subject={session.subject}
                              className='h-[16px] w-[16px]'
                              color='#0a0a0a'
                            />
                          </span>
                          <div className='min-w-0'>
                            <h3
                              className={`font-semibold text-[14px] break-words leading-tight ${THEME.text}`}
                            >
                              {session.subject}
                            </h3>
                            <p
                              className={`text-[11px] ${THEME.textMuted} flex items-center gap-1 mt-1 font-medium`}
                            >
                              <History className='h-3 w-3' />{' '}
                              {new Date(session.date).toLocaleDateString(
                                'pt-BR'
                              )}{' '}
                              <span className='mx-1'>•</span>{' '}
                              {new Date(session.date).toLocaleTimeString(
                                'pt-BR',
                                {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                }
                              )}
                            </p>
                          </div>
                        </div>
                        <div className='flex items-center gap-2'>
                          <span
                            className={`px-2 py-1 rounded text-[12px] font-bold whitespace-nowrap ${
                              isDarkMode
                                ? 'bg-neutral-800 text-neutral-300'
                                : 'bg-white border text-slate-600'
                            }`}
                          >
                            {formatDurationDetailed(session.durationMinutes)}
                          </span>
                          <button
                            onClick={() => handleStartEditSession(session)}
                            aria-label='Editar sessão'
                            className={`text-neutral-500 hover:text-[#EAB308E6] transition p-2 rounded-full ${
                              isDarkMode
                                ? 'hover:bg-neutral-800'
                                : 'hover:bg-yellow-50'
                            }`}
                          >
                            <Edit2 className='h-4 w-4' />
                          </button>
                          {deleteConfirmationId === session.id ? (
                            <div className='flex items-center gap-2'>
                              <button
                                onClick={() => handleDeleteSession(session.id)}
                                className='text-red-500 font-bold text-xs hover:underline'
                              >
                                Sim
                              </button>
                              <button
                                onClick={() => setDeleteConfirmationId(null)}
                                className={`${THEME.textMuted} font-bold text-xs hover:underline`}
                              >
                                Não
                              </button>
                            </div>
                          ) : (
                            <button
                              onClick={() =>
                                setDeleteConfirmationId(session.id)
                              }
                              className={`text-neutral-500 hover:text-red-500 transition p-2 rounded-full ${
                                isDarkMode
                                  ? 'hover:bg-neutral-800'
                                  : 'hover:bg-red-50'
                              }`}
                            >
                              <Trash2 className='h-4 w-4' />
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* === READINGS VIEW === */}
        {view === 'readings' && (
          <ReadingsView
            books={readingList.books}
            loadError={readingList.loadError}
            saveError={readingList.saveError}
            onRetry={readingList.retryLoad}
            onSave={readingList.saveBooks}
            isDarkMode={isDarkMode}
          />
        )}

        {/* === PROFILE VIEW (aberto pela foto no cabeçalho) === */}
        {view === 'profile' && (
          <div className='space-y-6 animate-in fade-in duration-300'>
            <div
              className={`${THEME.card} rounded-2xl border shadow-sm overflow-hidden`}
            >
              <div className='bg-[#EAB308E6] h-32 w-full relative'>
                <div className='absolute -bottom-12 left-1/2 -translate-x-1/2'>
                  {/* NOVA LÓGICA DE PERFIL (Conforme Solicitado):
                            Sempre renderiza o círculo de gradiente (bg-gradient-to-tr).
                            Se tiver foto -> Renderiza <img> dentro.
                            Se não tiver -> Renderiza <UserIcon> dentro (sem fundo branco extra, usando o padrão do tema para o container interno).
                        */}
                  <div
                    className={`w-24 h-24 rounded-full bg-gradient-to-tr from-[#FDE047E6] to-[#B45309E6] p-[2px] overflow-hidden relative group shadow-lg`}
                  >
                    <div
                      className={`w-full h-full rounded-full p-[1.5px] ${
                        isDarkMode ? 'bg-neutral-950' : 'bg-white'
                      }`}
                    >
                      <div
                        className={`w-full h-full rounded-full overflow-hidden flex items-center justify-center ${
                          isDarkMode ? 'bg-neutral-900' : 'bg-white'
                        }`}
                      >
                        {profile.photoUrl ? (
                          <img
                            src={profile.photoUrl}
                            alt='Perfil'
                            width={96}
                            height={96}
                            loading='lazy'
                            className='w-full h-full object-cover'
                          />
                        ) : (
                          <UserIcon
                            className={`h-10 w-10 ${
                              isDarkMode
                                ? 'text-neutral-500'
                                : 'text-neutral-400'
                            }`}
                          />
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
              <div className='pt-14 pb-6 px-6 text-center'>
                <h2 className={`text-xl font-bold ${THEME.text}`}>
                  {profile.name} {profile.surname}
                </h2>
                <p className={`text-sm ${THEME.textMuted} font-medium mt-1`}>
                  {profile.bio || 'Sem biografia'}
                </p>
                {profile.location && (
                  <p
                    className={`text-xs ${THEME.textMuted} mt-1 flex items-center justify-center gap-1`}
                  >
                    <MapPin className='h-3 w-3' style={ICON_SOLID_STYLE} />{' '}
                    {profile.location}
                  </p>
                )}
              </div>
            </div>

            <form
              onSubmit={handleSaveProfile}
              className={`${THEME.card} rounded-2xl border p-6 shadow-sm space-y-6`}
            >
              <div
                className={`flex items-center gap-2 ${
                  THEME.text
                } font-bold border-b pb-2 ${
                  isDarkMode ? 'border-neutral-800' : 'border-slate-100'
                }`}
              >
                <UserIcon className='h-5 w-5' style={ICON_SOLID_STYLE} /> Dados
                Pessoais
              </div>
              <div className='space-y-4'>
                <div>
                  <label
                    className={`block text-xs font-bold ${THEME.textMuted} uppercase mb-1`}
                  >
                    Nome
                  </label>
                  <input
                    type='text'
                    value={profile.name}
                    onChange={(e) =>
                      setProfile({ ...profile, name: e.target.value })
                    }
                    className={`w-full rounded-xl border p-4 outline-none font-medium focus:border-[#EAB308E6] ${THEME.input}`}
                  />
                </div>
                <div>
                  <label
                    className={`block text-xs font-bold ${THEME.textMuted} uppercase mb-1`}
                  >
                    Sobrenome
                  </label>
                  <input
                    type='text'
                    value={profile.surname}
                    onChange={(e) =>
                      setProfile({ ...profile, surname: e.target.value })
                    }
                    className={`w-full rounded-xl border p-4 outline-none font-medium focus:border-[#EAB308E6] ${THEME.input}`}
                  />
                </div>
                <div>
                  <label
                    className={`block text-xs font-bold ${THEME.textMuted} uppercase mb-1`}
                  >
                    Data de Nascimento
                  </label>
                  <input
                    type='date'
                    value={profile.birthdate}
                    onChange={(e) =>
                      setProfile({ ...profile, birthdate: e.target.value })
                    }
                    className={`w-full rounded-xl border p-4 outline-none font-medium focus:border-[#EAB308E6] ${THEME.input}`}
                  />
                </div>
                <div>
                  <label
                    className={`block text-xs font-bold ${THEME.textMuted} uppercase mb-1`}
                  >
                    Localização
                  </label>
                  <input
                    type='text'
                    placeholder='Cidade, Estado'
                    value={profile.location}
                    onChange={(e) =>
                      setProfile({ ...profile, location: e.target.value })
                    }
                    className={`w-full rounded-xl border p-4 outline-none font-medium focus:border-[#EAB308E6] ${THEME.input}`}
                  />
                </div>
                <div>
                  <label
                    className={`block text-xs font-bold ${THEME.textMuted} uppercase mb-1`}
                  >
                    Foto de Perfil
                  </label>
                  <div
                    className={`w-full rounded-xl border p-4 text-sm font-medium ${THEME.input}`}
                  >
                    {user?.photoURL
                      ? 'Usando a foto da sua conta Google.'
                      : 'Entre com Google para usar uma foto de perfil.'}
                  </div>
                </div>
                <div>
                  <label
                    className={`block text-xs font-bold ${THEME.textMuted} uppercase mb-1`}
                  >
                    Biografia
                  </label>
                  <textarea
                    rows={3}
                    value={profile.bio}
                    onChange={(e) =>
                      setProfile({ ...profile, bio: e.target.value })
                    }
                    className={`w-full rounded-xl border p-4 outline-none font-medium resize-none focus:border-[#EAB308E6] ${THEME.input}`}
                  />
                </div>
              </div>
              {/* Botão de salvar com gradiente sutil */}
              <button
                type='submit'
                disabled={isSavingProfile}
                className='w-full bg-gradient-to-br from-[#FDE047E6] to-[#EAB308E6] hover:to-[#CA8A04E6] text-black font-bold py-4 px-4 rounded-xl shadow-lg flex items-center justify-center gap-2 transition-transform active:scale-95 disabled:opacity-50'
              >
                <Save className='h-4 w-4' />
                {isSavingProfile ? 'Salvando...' : 'Salvar Alterações'}
              </button>
            </form>
          </div>
        )}
      </main>

      {/* Fixed Bottom Navigation - SÓLIDO COM LEVE TRANSLUCÊNCIA - HIDDEN IN ZEN MODE */}
      {!isZenMode && (
        <nav
          className={`fixed bottom-0 left-0 right-0 border-t flex justify-around z-50 px-2 py-[5px] pb-safe transition-colors duration-200 backdrop-blur-sm ${
            isDarkMode
              ? 'bg-neutral-950/95 border-neutral-800'
              : 'bg-white/95 border-slate-200'
          }`}
        >
          <button
            onClick={() => handleViewChange('home')}
            aria-label='Ir para página inicial'
            className={`flex flex-col items-center gap-1 p-2 rounded-xl w-16 transition-all ${
              view === 'home'
                ? `text-[${ICON_SOLID_COLOR}] scale-110`
                : THEME.textMuted
            }`}
          >
            <Home
              className='h-5 w-5'
              style={view === 'home' ? ICON_SOLID_STYLE : {}}
            />
            <span
              className='text-[10px] font-bold'
              style={{ color: view === 'home' ? ICON_SOLID_COLOR : '' }}
            >
              Início
            </span>
          </button>
          <button
            onClick={() => handleViewChange('calendar')}
            aria-label='Abrir calendário'
            className={`flex flex-col items-center gap-1 p-2 rounded-xl w-16 transition-all ${
              view === 'calendar'
                ? `text-[${ICON_SOLID_COLOR}] scale-110`
                : THEME.textMuted
            }`}
          >
            <CalendarIcon
              className='h-5 w-5'
              style={view === 'calendar' ? ICON_SOLID_STYLE : {}}
            />
            <span
              className='text-[10px] font-bold'
              style={{ color: view === 'calendar' ? ICON_SOLID_COLOR : '' }}
            >
              Calendário
            </span>
          </button>
          <button
            onClick={() => handleViewChange('statistics')}
            aria-label='Ver estatísticas de estudo'
            className={`flex flex-col items-center gap-1 p-2 rounded-xl w-16 transition-all ${
              view === 'statistics'
                ? `text-[${ICON_SOLID_COLOR}] scale-110`
                : THEME.textMuted
            }`}
          >
            <Activity
              className='h-5 w-5'
              style={view === 'statistics' ? ICON_SOLID_STYLE : {}}
            />
            <span
              className='text-[10px] font-bold'
              style={{ color: view === 'statistics' ? ICON_SOLID_COLOR : '' }}
            >
              Estatísticas
            </span>
          </button>
          <button
            onClick={() => handleViewChange('history')}
            aria-label='Ver histórico de sessões'
            className={`flex flex-col items-center gap-1 p-2 rounded-xl w-16 transition-all ${
              view === 'history'
                ? `text-[${ICON_SOLID_COLOR}] scale-110`
                : THEME.textMuted
            }`}
          >
            <History
              className='h-5 w-5'
              style={view === 'history' ? ICON_SOLID_STYLE : {}}
            />
            <span
              className='text-[10px] font-bold'
              style={{ color: view === 'history' ? ICON_SOLID_COLOR : '' }}
            >
              Histórico
            </span>
          </button>
          <button
            onClick={() => handleViewChange('readings')}
            aria-label='Abrir leituras'
            className={`flex flex-col items-center gap-1 p-2 rounded-xl w-16 transition-all ${
              view === 'readings'
                ? `text-[${ICON_SOLID_COLOR}] scale-110`
                : THEME.textMuted
            }`}
          >
            <BookOpen
              className='h-5 w-5'
              style={view === 'readings' ? ICON_SOLID_STYLE : {}}
            />
            <span
              className='text-[10px] font-bold'
              style={{ color: view === 'readings' ? ICON_SOLID_COLOR : '' }}
            >
              Leituras
            </span>
          </button>
        </nav>
      )}
    </div>
  );
}
