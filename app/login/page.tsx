"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Eye, EyeOff, Flame, Loader2, Mic, Sparkles, Target } from "lucide-react";
import { supabase, isSupabaseConfigured } from "@/lib/supabase";

/* ---------- Password policy (Sign Up) ---------- */
const PASSWORD_RULES: { id: string; label: string; short: string; test: (p: string) => boolean }[] = [
  { id: "len", label: "At least 8 characters", short: "at least 8 characters", test: (p) => p.length >= 8 },
  { id: "upper", label: "At least 1 uppercase letter (A–Z)", short: "an uppercase letter", test: (p) => /[A-Z]/.test(p) },
  { id: "lower", label: "At least 1 lowercase letter (a–z)", short: "a lowercase letter", test: (p) => /[a-z]/.test(p) },
  { id: "num", label: "At least 1 number (0–9)", short: "a number", test: (p) => /[0-9]/.test(p) },
  { id: "special", label: "At least 1 special character (e.g., !@#$%)", short: "a special character", test: (p) => /[^A-Za-z0-9\s]/.test(p) },
];

/** Turns a Supabase auth error into a short, friendly English message. */
const friendlyAuthError = (e: unknown): string => {
  const msg = (e instanceof Error ? e.message : typeof e === "object" && e !== null && "message" in e ? String((e as { message: unknown }).message) : "").toLowerCase();
  if (msg.includes("invalid login credentials")) return "Incorrect email or password.";
  if (msg.includes("already registered") || msg.includes("already been registered")) return "This email is already registered. Try signing in instead.";
  if (msg.includes("password") && (msg.includes("least") || msg.includes("short") || msg.includes("weak") || msg.includes("characters") || msg.includes("strong")))
    return "Password is too weak. Use at least 8 characters with an uppercase letter, a lowercase letter, a number, and a special character.";
  if (msg.includes("valid email") || msg.includes("invalid email")) return "Please enter a valid email address.";
  if (msg.includes("provider") && msg.includes("enabled")) return "Google sign-in isn't enabled for this project yet.";
  if (msg.includes("rate limit") || msg.includes("too many")) return "Too many attempts. Please wait a moment and try again.";
  if (msg.includes("fetch") || msg.includes("network")) return "Can't reach the server. Check your connection and try again.";
  return "Something went wrong. Please try again.";
};

const GoogleIcon = () => (
  <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
  </svg>
);

export default function LoginPage() {
  const router = useRouter();
  const [tab, setTab] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [resendBusy, setResendBusy] = useState(false);
  const [needsVerify, setNeedsVerify] = useState(false); // sign-in was refused because the email isn't verified yet
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  /* already signed in (e.g. returning from Google or an email link): go straight to the app */
  useEffect(() => {
    if (!supabase) return;
    let active = true;
    supabase.auth.getSession().then(({ data }) => { if (active && data.session) router.replace("/"); }).catch(() => { /* stay on the page */ });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => { if (active && session) router.replace("/"); });
    return () => { active = false; sub.subscription.unsubscribe(); };
  }, [router]);

  const clearMessages = () => { setError(""); setNotice(""); setNeedsVerify(false); };

  const continueAsGuest = () => {
    try { sessionStorage.setItem("speakpulse_guest", "true"); } catch { /* ignore */ }
    router.push("/");
  };

  const google = async () => {
    if (!supabase || googleBusy) return;
    setGoogleBusy(true); clearMessages();
    try {
      const { error: err } = await supabase.auth.signInWithOAuth({ provider: "google", options: { redirectTo: `${window.location.origin}/` } });
      if (err) throw err;
    } catch (e) {
      setError(friendlyAuthError(e));
      setGoogleBusy(false);
    }
  };

  const unmetRules = PASSWORD_RULES.filter((r) => !r.test(password));

  const submit = async () => {
    if (!supabase || busy) return;
    const mail = email.trim();
    if (!mail || !password) { setError("Please enter your email and password."); return; }
    if (tab === "signup" && unmetRules.length > 0) {
      setError(`Password is too weak. Please make sure it has at least 8 characters, including an uppercase letter, a lowercase letter, a number, and a special character. Still missing: ${unmetRules.map((r) => r.short).join(", ")}.`);
      return;
    }
    setBusy(true); clearMessages();
    try {
      if (tab === "signin") {
        const { error: err } = await supabase.auth.signInWithPassword({ email: mail, password });
        if (err) {
          if (err.message.toLowerCase().includes("email not confirmed")) {
            setNeedsVerify(true);
            setError("ยังไม่ได้ยืนยันอีเมล กรุณาเปิดกล่องจดหมาย (หรือโฟลเดอร์ Spam) แล้วกดลิงก์ยืนยันก่อนเข้าสู่ระบบ");
            return;
          }
          throw err;
        }
        router.replace("/");
      } else {
        const { data, error: err } = await supabase.auth.signUp({ email: mail, password, options: { emailRedirectTo: `${window.location.origin}/` } });
        if (err) throw err;
        if (data.user && data.user.identities && data.user.identities.length === 0) {
          setError("This email is already registered. Try signing in instead.");
        } else if (data.session) {
          router.replace("/"); // signed in right away (email confirmation is switched off in Supabase)
        } else if (data.user) {
          setNotice("ส่งลิงก์ยืนยันไปที่อีเมลของคุณแล้ว! กรุณาเปิดกล่องจดหมาย (หรือโฟลเดอร์ Spam) และกดยืนยันอีเมลก่อนเข้าสู่ระบบ");
          setPassword("");
          setTab("signin");
        }
      }
    } catch (e) {
      setError(friendlyAuthError(e));
    } finally { setBusy(false); }
  };

  const resend = async () => {
    const mail = email.trim();
    if (!supabase || resendBusy || !mail) return;
    setResendBusy(true);
    try {
      const { error: err } = await supabase.auth.resend({ type: "signup", email: mail, options: { emailRedirectTo: `${window.location.origin}/` } });
      if (err) throw err;
      setError(""); setNeedsVerify(false);
      setNotice("ส่งอีเมลยืนยันอีกครั้งแล้ว กรุณาตรวจสอบกล่องจดหมาย (หรือโฟลเดอร์ Spam)");
    } catch (e) {
      setError(friendlyAuthError(e));
    } finally { setResendBusy(false); }
  };

  const inputCls = "mt-1 h-11 w-full rounded-xl border border-white/10 bg-[#0B0E14]/60 px-3 text-sm text-white outline-none placeholder:text-gray-500 focus:border-indigo-500";

  return (
    <div className="min-h-screen w-full bg-[#090C14] text-white">
      <div className="mx-auto grid min-h-screen max-w-7xl gap-10 px-5 py-6 sm:px-8 lg:grid-cols-2 lg:gap-14">
        {/* Left: auth form */}
        <div className="flex flex-col">
          <button onClick={continueAsGuest} aria-label="SpeakPulse AI"
            className="w-fit bg-gradient-to-r from-indigo-300 to-blue-400 bg-clip-text text-xl font-bold text-transparent">
            SpeakPulse AI
          </button>

          <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center py-10">
            <h1 className="text-3xl font-extrabold leading-tight tracking-tight sm:text-4xl">Master spoken English with your AI coach</h1>
            <p className="mt-3 text-[#9CA3AF]">Sign in to save your progress and keep your streak, stages and saved phrases on every device.</p>

            <div className="mt-8 rounded-2xl border border-white/10 bg-[#111624] p-6 shadow-2xl sm:p-8">
              {!isSupabaseConfigured ? (
                <div className="rounded-xl border border-amber-300/30 bg-amber-300/5 p-4 text-sm text-amber-100">
                  <p className="font-semibold">Sign-in isn&apos;t set up yet</p>
                  <p className="mt-1 text-amber-100/80">Add NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY to .env.local and restart the app. You can still try everything as a guest.</p>
                </div>
              ) : (
                <>
                  <button onClick={google} disabled={googleBusy}
                    className="flex h-11 w-full items-center justify-center gap-3 rounded-xl border border-white/10 bg-white font-semibold text-gray-900 transition hover:bg-gray-100 disabled:opacity-60">
                    {googleBusy ? <Loader2 size={18} className="animate-spin" /> : <GoogleIcon />} Continue with Google
                  </button>

                  <div className="my-5 flex items-center gap-3 text-xs text-gray-500">
                    <span className="h-px flex-1 bg-white/10" /> or <span className="h-px flex-1 bg-white/10" />
                  </div>

                  <div className="grid grid-cols-2 gap-1 rounded-xl border border-white/10 bg-[#0B0E14]/60 p-1" role="tablist">
                    {(["signin", "signup"] as const).map((t) => (
                      <button key={t} role="tab" aria-selected={tab === t} onClick={() => { setTab(t); clearMessages(); }}
                        className={`rounded-lg py-1.5 text-sm font-medium transition ${
                          tab === t ? "bg-gradient-to-r from-[#4F46E5] to-[#3B82F6] text-white shadow-lg shadow-indigo-500/20" : "text-gray-400 hover:text-white"}`}>
                        {t === "signin" ? "Sign In" : "Sign Up"}
                      </button>
                    ))}
                  </div>

                  <form className="mt-4 space-y-3" onSubmit={(e) => { e.preventDefault(); submit(); }}>
                    <label className="block">
                      <span className="text-xs text-gray-400">Email</span>
                      <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" className={inputCls} />
                    </label>
                    <label className="block">
                      <span className="text-xs text-gray-400">Password</span>
                      <div className="relative">
                        <input type={showPassword ? "text" : "password"} autoComplete={tab === "signin" ? "current-password" : "new-password"} value={password}
                          onChange={(e) => setPassword(e.target.value)} placeholder={tab === "signup" ? "Create a strong password" : "password"} className={`${inputCls} pr-11`} />
                        <button type="button" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? "Hide password" : "Show password"} aria-pressed={showPassword}
                          className="absolute right-1 top-1 grid h-9 w-9 place-items-center rounded-lg text-gray-400 transition hover:bg-white/5 hover:text-white">
                          {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                        </button>
                      </div>
                    </label>

                    {tab === "signup" && (
                      <ul className="space-y-1.5 rounded-xl border border-white/10 bg-[#0B0E14]/40 p-3" aria-label="Password requirements">
                        {PASSWORD_RULES.map((r) => {
                          const ok = r.test(password);
                          return (
                            <li key={r.id} className={`flex items-center gap-2 text-xs transition-colors ${ok ? "text-emerald-400" : "text-gray-500"}`}>
                              <span className={`grid h-4 w-4 shrink-0 place-items-center rounded-full border ${ok ? "border-emerald-400 bg-emerald-400/15" : "border-white/15"}`}>
                                {ok && <Check size={10} strokeWidth={3} />}
                              </span>
                              {r.label}
                            </li>
                          );
                        })}
                      </ul>
                    )}

                    {error && <p role="alert" className="rounded-lg border border-red-400/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
                    {needsVerify && (
                      <button type="button" onClick={resend} disabled={resendBusy}
                        className="flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-amber-300/30 bg-amber-300/10 text-sm font-medium text-amber-100 transition hover:bg-amber-300/20 disabled:opacity-60">
                        {resendBusy && <Loader2 size={14} className="animate-spin" />} ส่งอีเมลยืนยันอีกครั้ง
                      </button>
                    )}
                    {notice && <p role="status" className="rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-3 py-2.5 text-sm font-medium text-emerald-300">{notice}</p>}

                    <button type="submit" disabled={busy}
                      className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#4F46E5] to-[#3B82F6] font-semibold text-white shadow-lg shadow-indigo-500/30 transition hover:brightness-110 disabled:opacity-60">
                      {busy ? <><Loader2 size={16} className="animate-spin" /> {tab === "signin" ? "Signing in…" : "Creating account…"}</> : tab === "signin" ? "Sign In" : "Create Account"}
                    </button>
                  </form>
                </>
              )}
            </div>

            <button onClick={continueAsGuest}
              className="mt-5 rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-center text-sm text-gray-300 transition hover:bg-white/10 hover:text-white">
              Continue as Guest (Not record any data)
            </button>
          </div>
        </div>

        {/* Right: showcase (desktop only) */}
        <div className="hidden items-center lg:flex">
          <div className="w-full rounded-3xl border border-white/10 bg-gradient-to-br from-[#131A2E] via-[#0F1422] to-[#1A103C] p-10">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs text-gray-300">
                <Sparkles size={13} className="text-blue-400" /> Live AI feedback
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-orange-300/20 bg-orange-400/10 px-3 py-1 text-sm text-orange-300"><Flame size={14} /> 12-day streak</span>
            </div>

            <div className="mt-8 space-y-3">
              <div className="max-w-[80%] rounded-2xl border border-white/10 bg-[#131722] px-4 py-2.5 text-sm text-gray-100">Hi there! What can I get started for you today?</div>
              <div className="ml-auto max-w-[80%] rounded-2xl bg-gradient-to-r from-[#4F46E5] to-[#3B82F6] px-4 py-2.5 text-sm text-white">can I have one iced latte with less sugar please</div>
              <div className="rounded-xl border border-white/10 bg-[#131722] p-3 text-sm">
                <p className="flex items-start gap-2 text-gray-200"><span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-emerald-400" />ประโยคนี้ใช้ได้เลย! ถ้าอยากให้ฟังสุภาพขึ้น ลองใช้ “I’d like…”</p>
                <p className="mt-2 border-t border-white/10 pt-2 text-blue-300">“I’d like one iced latte with less sugar, please.”</p>
              </div>
            </div>

            <div className="mt-6 grid grid-cols-2 gap-3">
              <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
                <p className="flex items-center gap-2 text-xs text-gray-400"><Target size={14} className="text-blue-400" /> Mission</p>
                <p className="mt-1 text-sm text-white">Order 1 iced latte</p>
                <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/10"><div className="h-full w-4/5 rounded-full bg-gradient-to-r from-[#4F46E5] to-[#3B82F6]" /></div>
              </div>
              <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
                <p className="flex items-center gap-2 text-xs text-gray-400"><Mic size={14} className="text-blue-400" /> Stages cleared</p>
                <p className="mt-1 text-sm text-white">8 stages</p>
                <p className="mt-3 flex items-center gap-1.5 text-xs text-emerald-300"><Check size={12} strokeWidth={3} /> Synced to the cloud</p>
              </div>
            </div>

            <p className="mt-8 text-lg font-medium leading-snug text-white/90">“Fluency isn’t about perfect English. It’s about speaking every single day.”</p>
          </div>
        </div>
      </div>
    </div>
  );
}