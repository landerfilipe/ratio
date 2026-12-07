import {
  Atom,
  BookOpen,
  Brain,
  ChessQueen,
  ChartLine,
  Cpu,
  Dna,
  Euro,
  FlaskConical,
  GraduationCap,
  Languages,
  Microscope,
  PenTool,
  Quote,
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
const latinCrossIcon = new URL(
  '../assets/subject-icons/cruz-latina.svg',
  import.meta.url
).href;
const squareRootIcon = new URL(
  '../assets/subject-icons/square-root.svg',
  import.meta.url
).href;
const CUSTOM_SUBJECT_ICONS: Record<string, string> = {
  Bíblia: latinCrossIcon,
  'Estudos Sociais': atlasIcon,
  Matemática: squareRootIcon,
};

const SUBJECT_ICONS: Record<string, LucideIcon> = {
  // "Ciências" saiu da lista de disciplinas (virou Física/Química/Biologia/
  // Astronomia), mas o ícone fica para as sessões antigas continuarem certas.
  Ciências: FlaskConical,
  Física: Atom,
  Química: FlaskConical,
  Biologia: Dna,
  Astronomia: Telescope,
  Oficina: Wrench,
  Economia: Euro,
  Engenharia: Cpu,
  Epistemologia: Microscope,
  Estratégia: ChessQueen,
  Filosofia: Quote,
  Idiomas: Languages,
  Linguagem: PenTool,
  'Provas e Carreira': GraduationCap,
  Psicologia: Brain,
  Direito: Scale,
  Estatística: ChartLine,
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
      style={{ color, stroke: color }}
    />
  );
};
