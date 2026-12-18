import { createFileRoute } from "@tanstack/react-router";
import { AuthPanel } from "@/chemstream/AuthPanel";

export const Route = createFileRoute("/login")({
  head: () => ({
    meta: [
      { title: "เข้าสู่ระบบ | ChemStream+" },
      { name: "description", content: "เข้าสู่ระบบหรือสมัครสมาชิก ChemStream+ เพื่อดูหนัง ซีรีส์ พากย์ไทย/ซับไทย" },
      // หน้าล็อกอินไม่ควรถูก index แต่ต้องให้บอท crawl ได้ (ไม่บล็อกใน robots.txt)
      { name: "robots", content: "noindex,follow" },
    ],
  }),
  component: Login,
});

function Login() {
  return (
    <main className="grid min-h-screen place-items-center bg-bg p-6 text-fg">
      <AuthPanel />
    </main>
  );
}
