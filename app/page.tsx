import Game from "@/components/Game";
import { AuthProvider } from "@/components/AuthProvider";

export default function Home() {
  return <AuthProvider><Game /></AuthProvider>;
}
