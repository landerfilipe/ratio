import {
  Atom,
  BookOpen,
  Brain,
  ChessQueen,
  ChartLine,
  Cpu,
  Dna,
  Drill,
  Euro,
  FlaskConical,
  GraduationCap,
  Handshake,
  Hourglass,
  Languages,
  Map as MapIcon,
  Microscope,
  PenTool,
  Salad,
  Scale,
  Telescope,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { ICON_SOLID_COLOR } from '../lib/theme';

const atlasIcon = new URL(
  '../assets/subject-icons/atlas.svg',
  import.meta.url
).href;
const crossIcon = new URL(
  '../assets/subject-icons/cruz-latina.svg',
  import.meta.url
).href;
const squareRootIcon = new URL(
  '../assets/subject-icons/square-root.svg',
  import.meta.url
).href;
const dumbbellIcon = new URL(
  '../assets/subject-icons/dumbbell.svg',
  import.meta.url
).href;
const quoteIcon = new URL(
  '../assets/subject-icons/quote.svg',
  import.meta.url
).href;
const CUSTOM_SUBJECT_ICONS: Record<string, string> = {
  Filosofia: quoteIcon,
  Matemática: squareRootIcon,
  Religião: crossIcon,
  Treinamento: dumbbellIcon,
  // Disciplinas que saíram da lista: ícones mantidos só para sessões antigas.
  Bíblia: crossIcon,
  'Estudos Sociais': atlasIcon,
};

// Ajuste óptico: ícones cujo desenho tem o "peso" deslocado no quadro.
// A furadeira concentra corpo e cabo à esquerda/em cima (a broca fina fica à
// direita), então parece descentralizada no círculo sem esse empurrão.
const ICON_OPTICAL_OFFSET: Record<string, string> = {
  Engenharia: 'translate(12.5%, 5%)',
};

const SUBJECT_ICONS: Record<string, LucideIcon> = {
  Alimentação: Salad,
  Astronomia: Telescope,
  Biologia: Dna,
  Direito: Scale,
  Economia: Euro,
  Engenharia: Drill,
  Epistemologia: Microscope,
  Estatística: ChartLine,
  Estratégia: ChessQueen,
  Física: Atom,
  Geografia: MapIcon,
  História: Hourglass,
  Idiomas: Languages,
  Linguagem: PenTool,
  Oficina: Wrench,
  Política: Handshake,
  'Provas e Carreira': GraduationCap,
  Psicologia: Brain,
  Química: FlaskConical,
  Tecnologia: Cpu,
  // Saiu da lista (virou Física/Química/Biologia/Astronomia): só sessões antigas.
  Ciências: FlaskConical,
};

interface SubjectIconProps {
  subject: string;
  className?: string;
  color?: string;
}

export const SubjectIcon = ({
  subject,
  className = 'h-4 w-4',
  color = ICON_SOLID_COLOR,
}: SubjectIconProps) => {
  const customIcon = CUSTOM_SUBJECT_ICONS[subject];

  if (customIcon) {
    return (
      <span
        aria-hidden='true'
        className={`${className} inline-block`}
        style={{
          backgroundColor: color,
          WebkitMaskImage: `url("${customIcon}")`,
          WebkitMaskPosition: 'center',
          WebkitMaskRepeat: 'no-repeat',
          WebkitMaskSize: 'contain',
          maskImage: `url("${customIcon}")`,
          maskPosition: 'center',
          maskRepeat: 'no-repeat',
          maskSize: 'contain',
        }}
      />
    );
  }

  const Icon = SUBJECT_ICONS[subject] ?? BookOpen;

  return (
    <Icon
      aria-hidden='true'
      className={className}
      focusable='false'
      style={{ color, stroke: color, transform: ICON_OPTICAL_OFFSET[subject] }}
    />
  );
};
