import {
  Boxes,
  Calendar,
  FileHeart,
  Package,
  Percent,
  Receipt,
  Repeat,
  Sparkles,
  Users,
  type LucideProps,
} from "lucide-react";
import type { ModuleIconName } from "@/core/modules/registry";

export function ModuleIcon({
  name,
  ...props
}: { name: ModuleIconName } & LucideProps) {
  switch (name) {
    case "sparkles":
      return <Sparkles {...props} />;
    case "calendar":
      return <Calendar {...props} />;
    case "users":
      return <Users {...props} />;
    case "file-heart":
      return <FileHeart {...props} />;
    case "package":
      return <Package {...props} />;
    case "receipt":
      return <Receipt {...props} />;
    case "percent":
      return <Percent {...props} />;
    case "boxes":
      return <Boxes {...props} />;
    case "repeat":
      return <Repeat {...props} />;
  }
}
