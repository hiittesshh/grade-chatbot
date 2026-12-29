import Link from "next/link";

export function TopBar() {
  return (
    <header className="b-top">
      <div className="b-top-in">
        <Link className="b-mark" href="/s4b">
          <span className="b-mark-name">Grade Capital</span>
          <span className="b-mark-sub">Hiring</span>
        </Link>
      </div>
    </header>
  );
}
