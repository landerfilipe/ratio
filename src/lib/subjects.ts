// --- Lista Fixa de Disciplinas ---
export const FIXED_SUBJECTS = [
   'Alimentação',
   'Astronomia',
   'Biologia',
   'Direito',
   'Economia',
   'Engenharia',
   'Epistemologia',
   'Estatística',
   'Estratégia',
   'Filosofia',
   'Física',
   'Geografia',
   'História',
   'Idiomas',
   'Linguagem',
   'Matemática',
   'Oficina',
   'Política',
   'Provas e Carreira',
   'Psicologia',
   'Química',
   'Religião',
   'Tecnologia',
   'Treinamento'
].sort();

// Disciplinas renomeadas 1:1. Registros antigos com o nome velho passam a
// valer como o novo nas Leituras (ao carregar e ao importar). Sessões de
// estudo antigas mantêm o nome gravado até serem trocadas no Histórico.
export const RENAMED_SUBJECTS: Record<string, string> = {
   Bíblia: 'Religião',
};
