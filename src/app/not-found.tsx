import Link from "next/link";

export default function NotFound() {
  return (
    <div className="mx-auto max-w-xl pt-20 text-center">
      <div className="eyebrow">404</div>
      <h1 className="serif mt-3 text-4xl font-medium text-cream">Nie znaleziono strony</h1>
      <p className="mt-3 text-sm text-muted">Ten adres nie istnieje albo aktywo nie jest już dostępne.</p>
      <Link href="/" className="btn btn-primary mt-6">
        Wróć do briefingu
      </Link>
    </div>
  );
}
