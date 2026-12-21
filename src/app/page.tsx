import { redirect } from "next/navigation";
import Workspace from "./Workspace";

export default function HomePage() {
  // Existing installs keep their protected dashboard until the API cutover.
  if (!process.env.NEXT_PUBLIC_API_URL && process.env.NEXT_PUBLIC_SUPABASE_URL) {
    redirect("/dashboard");
  }
  return <Workspace />;
}
