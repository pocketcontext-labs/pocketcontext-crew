import {
  Archive,
  Ban,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  ExternalLink,
  History,
  Link2,
  LogOut,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Share,
  Unlock,
  User,
  X,
} from "lucide-react";

const iconMap = {
  back: ChevronLeft,
  forward: ChevronRight,
  up: ChevronUp,
  down: ChevronDown,
  close: X,
  more: MoreHorizontal,
  link: Link2,
  share: Share,
  external: ExternalLink,
  copy: Copy,
  check: Check,
  history: History,
  signOut: LogOut,
  archive: Archive,
  person: User,
  note: MessageSquare,
  reject: Ban,
  unlock: Unlock,
  pencil: Pencil,
} as const;

export type IconName = keyof typeof iconMap;

export function Icon({
  name,
  size = 16,
  className = "crew-icon",
}: {
  name: IconName;
  size?: number;
  className?: string;
}) {
  const Glyph = iconMap[name];
  return (
    <Glyph
      size={size}
      strokeWidth={1.9}
      className={className}
      aria-hidden="true"
      focusable="false"
    />
  );
}
