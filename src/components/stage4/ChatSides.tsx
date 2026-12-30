import { GradeMark } from "@/components/chat/GradeLogo";
import goldG from "./g-gold.webp";
import { TIME_LIMIT_MIN } from "@/lib/stage4/time-limit";

const FACTS = [
  { k: "Format", v: "Chat with our AI teammate" },
  { k: "Time", v: `${TIME_LIMIT_MIN} minutes` },
  { k: "Activity", v: "One Instagram post" },
  { k: "Reviewed by", v: "Grade\u2019s hiring team" },
];

/** Left of the chat on wide screens: what this assessment is. No progress or step counter on purpose. */
export function RoleSide() {
  return (
    <aside className="chatroom__side chatroom__side--role" aria-label="About this assessment">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="side__g" src={goldG.src} width={1400} height={1400} alt="" />
      <div className="side__in">
      <p className="portal__brand"><GradeMark size={26} />Grade Capital</p>
      <h2 className="portal__title">Social Presence Officer</h2>
      <p className="side__text">Runs Grade&rsquo;s Instagram and other social channels.</p>
      <dl className="facts">
        {FACTS.map((f) => (
          <div key={f.k}>
            <dt>{f.k}</dt>
            <dd>{f.v}</dd>
          </div>
        ))}
      </dl>
      <p className="side__note">If something isn&rsquo;t clear, ask in the chat. English and Hinglish are both fine.</p>
      </div>
    </aside>
  );
}

/** Right of the chat: the candidate's own post, once they make it. */
export function PostSide({ imageUrl, making, over }: { imageUrl?: string; making: boolean; over: boolean }) {
  const text = imageUrl
    ? over || !making ? "The post you made for this assessment." : "Your latest draft."
    : over ? "No post was made in this chat."
    : making ? "Describe it in the studio, or upload your own."
    : "You\u2019ll make one later in the chat. It will appear here.";
  return (
    <aside className="chatroom__side chatroom__side--post" aria-label="Your post">
      <h2 className="portal__title">Your Instagram post</h2>
      <p className="side__text">{text}</p>
      <div className="ig" aria-hidden={!imageUrl || undefined}>
        <div className="ig__top"><span className="ig__face"><GradeMark size={16} /></span>Grade Capital</div>
        {imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={imageUrl} src={imageUrl} alt="Your post" />
        ) : (
          <div className="ig__empty">
            <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3.5" y="3.5" width="17" height="17" rx="2.5" />
              <circle cx="9" cy="9" r="1.6" />
              <path d="m4 17 5-4.5 3.5 3 3.5-4 4.5 4.5" />
            </svg>
          </div>
        )}
        <div className="ig__bar" aria-hidden>
          <svg viewBox="0 0 24 24"><path d="M12 20s-7.500-4.600-7.500-10.200A4.300 4.300 0 0 1 12 7a4.300 4.300 0 0 1 7.500 2.800C19.500 15.400 12 20 12 20Z" /></svg>
          <svg viewBox="0 0 24 24"><path d="M20 11.500a8 8 0 0 1-11.700 7.100L4 20l1.400-4.300A8 8 0 1 1 20 11.500Z" /></svg>
          <svg viewBox="0 0 24 24"><path d="M20.500 4 3.500 10l7 3.500 3.500 7L20.500 4ZM10.500 13.500 20.500 4" /></svg>
          <svg viewBox="0 0 24 24"><path d="M6.500 4h11v16L12 15.500 6.500 20V4Z" /></svg>
        </div>
      </div>
    </aside>
  );
}
