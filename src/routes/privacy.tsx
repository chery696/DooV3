import { createFileRoute, Link } from "@tanstack/react-router";
import { absoluteUrl } from "@/lib/seo/config";
import { buildPageMeta, composeTitle } from "@/lib/seo/meta";
import { getSeoConfigFn } from "@/lib/seo/seo-fns";

export const Route = createFileRoute("/privacy")({
  loader: async () => {
    const config = await getSeoConfigFn();
    return {
      siteUrl: config.siteUrl,
      siteName: config.siteName,
      defaultOgImage: config.defaultOgImage,
      gscToken: config.gscToken,
    };
  },
  head: ({ loaderData }) => {
    if (!loaderData) return { meta: [] };
    return buildPageMeta(
      {
        title: composeTitle("นโยบายความเป็นส่วนตัว", loaderData.siteName),
        description: "นโยบายความเป็นส่วนตัวของ ChemStream+ ข้อมูลที่เก็บ ระยะเวลาเก็บ และสิทธิของสมาชิก",
        canonical: absoluteUrl(loaderData.siteUrl, "/privacy"),
        image: loaderData.defaultOgImage,
        imageWidth: 1200,
        imageHeight: 630,
        type: "website",
        siteName: loaderData.siteName,
        gscToken: loaderData.gscToken,
      },
      { defaultOgImage: loaderData.defaultOgImage },
    );
  },
  component: PrivacyPage,
});

function PrivacyPage() {
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-4 p-6 text-fg">
      <h1 className="text-2xl font-extrabold">ความเป็นส่วนตัว</h1>
      <p className="text-sm leading-relaxed text-muted">
        เราเก็บข้อมูลเท่าที่จำเป็นต่อการให้บริการ และไม่ใช้ตัวติดตามโฆษณาหรือพิกเซลจากบุคคลที่สาม
        ข้อความนี้อธิบายข้อมูลที่เก็บ ระยะเวลาเก็บ และสิทธิของคุณ
      </p>

      <section className="rounded-2xl border border-line bg-panel p-4 text-sm">
        <h2 className="mb-2 font-bold">ข้อมูลที่เราเก็บ</h2>
        <ul className="list-disc space-y-1 pl-5 text-muted">
          <li>บัญชี: อีเมล ชื่อที่แสดง และรหัสผ่านที่เข้ารหัสแล้ว (ไม่เคยเห็นรหัสผ่านจริง)</li>
          <li>การใช้งาน: แต้ม ประวัติแต้ม VIP รายการโปรด ดูภายหลัง ความคืบหน้าการดู และคอมเมนท์</li>
          <li>ความปลอดภัย: บันทึกว่าใครทำอะไร (audit) และเหตุการณ์ความปลอดภัย โดยไม่เก็บรหัสผ่านหรือ session token</li>
        </ul>
      </section>

      <section className="rounded-2xl border border-line bg-panel p-4 text-sm">
        <h2 className="mb-2 font-bold">ข้อมูลที่เราไม่เก็บ</h2>
        <ul className="list-disc space-y-1 pl-5 text-muted">
          <li>ไม่เก็บ IP แบบเต็มในบันทึก เพื่อวัตถุประสงค์ทั่วไป</li>
          <li>ไม่ใช้ Tracking Pixel หรือ Advertising Tracker ข้ามเว็บไซต์</li>
          <li>ไม่ขายหรือเปิดเผยข้อมูลสมาชิกให้บุคคลภายนอก</li>
          <li>ไม่ส่งอีเมลหรือข้อมูลบัญชีของสมาชิกผ่าน API สาธารณะ</li>
        </ul>
      </section>

      <section className="rounded-2xl border border-line bg-panel p-4 text-sm">
        <h2 className="mb-2 font-bold">ระยะเวลาเก็บข้อมูล</h2>
        <ul className="list-disc space-y-1 pl-5 text-muted">
          <li>การแจ้งเตือน: 180 วัน</li>
          <li>บันทึกเหตุการณ์ความปลอดภัย: 30 วัน</li>
          <li>บันทึกการทำงานของแอดมิน: 365 วัน</li>
          <li>ตัวนับ rate limit: 1 วัน</li>
        </ul>
        <p className="mt-2 text-muted">ผู้ดูแลระบบปรับระยะเวลาได้ในหน้าแอดมิน และเรียกใช้การลบข้อมูลตามกำหนดได้ทันที</p>
      </section>

      <section className="rounded-2xl border border-line bg-panel p-4 text-sm">
        <h2 className="mb-2 font-bold">สิทธิของคุณ</h2>
        <ul className="list-disc space-y-1 pl-5 text-muted">
          <li>เปิดหน้า <b>โปรไฟล์</b> แล้วกด <b>ดาวน์โหลดข้อมูล (JSON)</b> เพื่อรับข้อมูลทั้งหมดของคุณ</li>
          <li>เปิดหน้าโปรไฟล์แล้วกด <b>ลบบัญชีของฉัน</b> พิมพ์ DELETE เพื่อยืนยัน</li>
          <li>เมื่อลบบัญชี ข้อมูลที่เกี่ยวกับคุณจะถูกลบหรือทำให้ไม่ระบุตัวตน และเข้าสู่ระบบด้วยบัญชีเดิมไม่ได้อีก</li>
        </ul>
      </section>

      <section className="rounded-2xl border border-line bg-panel p-4 text-sm">
        <h2 className="mb-2 font-bold">มาตรการรักษาความปลอดภัย</h2>
        <ul className="list-disc space-y-1 pl-5 text-muted">
          <li>ตอบกลับด้วย security headers ทุกหน้า: nosniff, referrer policy, permissions policy และ HSTS เมื่อใช้ HTTPS</li>
          <li>หน้าเว็บและ API ของสมาชิกตั้งเป็น private, no-store ไม่ให้แคชร่วมเก็บข้อมูลของสมาชิก</li>
          <li>ไม่ส่ง source map หรือข้อมูลส่วนตัวออกไปในไฟล์ JavaScript ของเว็บ</li>
          <li>หน้า error ใน production แสดงข้อความกลาง ๆ ไม่มีรายละเอียด SQL หรือพาธไฟล์</li>
          <li>สิทธิ์แอดมินมาจากรายชื่ออีเมลฝั่งเซิร์ฟเวอร์ (ADMIN_EMAILS) เท่านั้น</li>
          <li>บันทึกความปลอดภัยเปิดให้เฉพาะแอดมิน และลบตามระยะเวลาที่กำหนด</li>
        </ul>
        <p className="mt-2 text-muted">ผู้ดูแลเว็บควรใช้ CDN หรือ reverse proxy หน้าซีร์ฟเวอร์ และไม่เปิดเผย IP ต้นทางต่อสาธารณะ</p>
      </section>

      <p className="text-xs text-muted">
        หมายเหตุ: ไม่มีระบบใดป้องกันการติดตามได้ 100% เครือข่าย โฮสติ้ง หรือ CDN ที่เราใช้ยังอาจเก็บบันทึกการเข้าถึงตามนโยบายของผู้ให้บริการ
      </p>

      <Link to="/" className="text-sm font-semibold text-accent">
        กลับหน้าแรก
      </Link>
    </main>
  );
}
