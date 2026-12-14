import React, { useState, useEffect, useRef } from 'react';
import {
  KeyRound,
  Volume2,
  VolumeX,
  ClipboardPaste,
  AlertCircle,
  ShieldCheck,
  Clock,
  Zap,
  X
} from 'lucide-react';
import { KEY_VERIFY_URL, verifyAndUnlockStudyKey } from '../utils/studyKeyAuth.ts';

interface KeyVerificationModalProps {
  isOpen: boolean;
  videoTitle?: string;
  onClose: () => void;
  onVerified: () => void;
}

const EQUALIZER_BARS = [
  { height: 'h-4', color: 'bg-emerald-400', delay: 'delay-0' },
  { height: 'h-7', color: 'bg-teal-400', delay: 'delay-75' },
  { height: 'h-5', color: 'bg-cyan-400', delay: 'delay-150' },
  { height: 'h-8', color: 'bg-sky-400', delay: 'delay-100' },
  { height: 'h-6', color: 'bg-blue-400', delay: 'delay-200' },
  { height: 'h-4', color: 'bg-indigo-400', delay: 'delay-300' },
  { height: 'h-7', color: 'bg-violet-400', delay: 'delay-75' },
  { height: 'h-5', color: 'bg-purple-400', delay: 'delay-150' },
  { height: 'h-8', color: 'bg-fuchsia-400', delay: 'delay-0' },
  { height: 'h-6', color: 'bg-pink-400', delay: 'delay-200' },
  { height: 'h-4', color: 'bg-rose-400', delay: 'delay-300' },
  { height: 'h-7', color: 'bg-orange-400', delay: 'delay-100' },
  { height: 'h-5', color: 'bg-amber-400', delay: 'delay-150' },
  { height: 'h-6', color: 'bg-yellow-300', delay: 'delay-75' }
];

export const KeyVerificationModal: React.FC<KeyVerificationModalProps> = ({
  isOpen,
  videoTitle,
  onClose,
  onVerified
}) => {
  const [keyInput, setKeyInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [activeStep, setActiveStep] = useState<1 | 2 | 3>(3);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);

  const stopSpeech = () => {
    try {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    } catch {}
    setIsSpeaking(false);
  };

  const speakGuide = () => {
    if (isMuted) return;
    try {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        setIsSpeaking(true);
        return;
      }
      window.speechSynthesis.cancel();
      const msg = new SpeechSynthesisUtterance(
        'Key verify karne ke liye Get Verification Key par click karein, key copy karein, aur yahan paste karke Verify and Unlock par click karein.'
      );
      msg.lang = 'hi-IN';
      msg.rate = 1;
      msg.onstart = () => setIsSpeaking(true);
      msg.onend = () => setIsSpeaking(false);
      msg.onerror = () => setIsSpeaking(false);
      utteranceRef.current = msg;
      setIsSpeaking(true);
      window.speechSynthesis.speak(msg);
    } catch {
      setIsSpeaking(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      setKeyInput('');
      setError(null);
      setPasteNotice(null);
      setActiveStep(3);
      if (!isMuted) {
        speakGuide();
      }
    } else {
      stopSpeech();
    }
    return () => {
      stopSpeech();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  if (!isOpen) return null;

  const handleToggleAudio = () => {
    if (isMuted || !isSpeaking) {
      setIsMuted(false);
      try {
        if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
          window.speechSynthesis.cancel();
          const msg = new SpeechSynthesisUtterance(
            'Key verify karne ke liye Get Verification Key par click karein, key copy karein, aur yahan paste karke Verify and Unlock par click karein.'
          );
          msg.lang = 'hi-IN';
          msg.rate = 1;
          msg.onstart = () => setIsSpeaking(true);
          msg.onend = () => setIsSpeaking(false);
          msg.onerror = () => setIsSpeaking(false);
          utteranceRef.current = msg;
          setIsSpeaking(true);
          window.speechSynthesis.speak(msg);
        } else {
          setIsSpeaking(true);
        }
      } catch {}
    } else {
      setIsMuted(true);
      stopSpeech();
    }
  };

  const handlePaste = async () => {
    setError(null);
    setPasteNotice(null);
    try {
      if (navigator?.clipboard?.readText) {
        const text = await navigator.clipboard.readText();
        if (text && text.trim()) {
          setKeyInput(text.trim());
          setActiveStep(3);
          setPasteNotice('Key pasted!');
          setTimeout(() => setPasteNotice(null), 1800);
          return;
        }
      }
      setError('Clipboard is empty. Please paste your key manually.');
    } catch {
      setError('Clipboard permission blocked. Please long-press and paste your key.');
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const res = verifyAndUnlockStudyKey(keyInput);
    if (!res.ok) {
      setError(res.error || 'Invalid key. Please get a valid Study Key and try again.');
      return;
    }
    setError(null);
    stopSpeech();
    onVerified();
  };

  return (
    <div className="fixed inset-0 z-[65] flex items-center justify-center p-3 sm:p-4 bg-black/85 backdrop-blur-md">
      <div className="absolute inset-0" onClick={onClose} />

      {/* Outer lime-gold glowing double-frame border */}
      <div className="relative z-10 w-full max-w-[420px] rounded-[30px] p-[2px] bg-gradient-to-b from-[#d9f99d] via-[#a3e635]/80 to-[#d9f99d] shadow-[0_0_45px_rgba(163,230,53,0.22)]">
        <div className="rounded-[28px] p-[3px] bg-[#090714]">
          <div className="relative rounded-[25px] border border-[#c4d84d]/70 bg-gradient-to-b from-[#17122b] via-[#100c1f] to-[#0b0816] px-4 sm:px-5 pt-5 pb-4 overflow-hidden">
            {/* Ambient subtle top glow */}
            <div className="pointer-events-none absolute -top-16 left-1/2 -translate-x-1/2 w-52 h-32 bg-purple-600/20 blur-3xl rounded-full" />

            {/* Top Premium Pill */}
            <div className="flex justify-center mb-3.5 relative">
              <span className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-[#191632] border border-cyan-400/50 text-[10px] sm:text-[11px] font-extrabold tracking-wider uppercase text-amber-300 shadow-[0_0_15px_rgba(34,211,238,0.18)]">
                <span aria-hidden="true">👑</span>
                <span aria-hidden="true">✨</span>
                <span>L2R STUDY PREMIUM</span>
                <span aria-hidden="true">✨</span>
              </span>
            </div>

            {/* Center Glowing Padlock + Key Emblem */}
            <div className="flex justify-center mb-2.5">
              <div className="w-16 h-16 rounded-full bg-[#191333] border-2 border-[#d4e157] shadow-[0_0_24px_rgba(212,225,87,0.3)] flex items-center justify-center">
                <span className="text-3xl leading-none select-none" aria-hidden="true">
                  🔐
                </span>
              </div>
            </div>

            {/* Title & Hinglish Subtitle */}
            <div className="text-center mb-3.5">
              <h2 className="text-xl sm:text-[22px] font-extrabold tracking-tight font-heading flex items-center justify-center gap-1.5">
                <span aria-hidden="true">🔓</span>
                <span className="bg-gradient-to-r from-[#a855f7] via-[#9333ea] to-[#818cf8] bg-clip-text text-transparent">
                  Unlock Premium
                </span>
              </h2>
              <p className="text-xs text-zinc-200 mt-1 flex items-center justify-center gap-1.5">
                <span aria-hidden="true">🎯</span>
                <span>Key daalo aur 24 ghante enjoy karo</span>
                <span aria-hidden="true">🎉</span>
              </p>
              {videoTitle && (
                <p className="text-[11px] text-zinc-400 mt-1 line-clamp-1 px-2">
                  {videoTitle}
                </p>
              )}
            </div>

            {/* L2R Assistant Voice & Equalizer Bar */}
            <div className="rounded-2xl bg-[#161229]/95 border border-white/15 px-3 py-2.5 mb-3 flex items-center gap-3 shadow-inner">
              <div className="w-10 h-10 rounded-full bg-[#141933] border border-cyan-400/60 shadow-[0_0_14px_rgba(34,211,238,0.28)] flex items-center justify-center shrink-0 text-xl select-none">
                <span aria-hidden="true">🤖</span>
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1 text-[11px] font-bold text-sky-400 mb-1">
                  <span aria-hidden="true">🎙️</span>
                  <span>L2R Assistant</span>
                </div>

                {/* Equalizer Bars */}
                <div className="flex items-end gap-[3px] h-7 mb-1">
                  {EQUALIZER_BARS.map((bar, idx) => (
                    <span
                      key={idx}
                      className={`w-[3px] rounded-full ${bar.color} ${
                        isSpeaking && !isMuted
                          ? `${bar.height} animate-pulse ${bar.delay}`
                          : 'h-2 opacity-60'
                      } transition-all duration-300`}
                    />
                  ))}
                </div>

                <div className="flex items-center gap-1 text-[10px] font-medium text-sky-300/90">
                  <span aria-hidden="true">🔊</span>
                  <span>
                    {isMuted
                      ? 'Audio muted — tap speaker to listen'
                      : isSpeaking
                      ? 'Assistant bol raha hai...'
                      : 'Tap speaker to hear steps'}
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={handleToggleAudio}
                aria-label={isMuted ? 'Unmute assistant guide' : 'Mute assistant guide'}
                className="w-9 h-9 rounded-full bg-[#1e1a3a] hover:bg-[#27224b] border border-indigo-400/35 flex items-center justify-center text-sky-400 shrink-0 transition-colors"
              >
                {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
            </div>

            {/* 3-Step Indicator Pills */}
            <div className="grid grid-cols-3 gap-2 mb-3">
              {[
                { step: 1 as const, badge: '1', label: 'Get Key' },
                { step: 2 as const, badge: '2', label: 'Copy' },
                { step: 3 as const, badge: '3', label: 'Unlock' }
              ].map((item) => {
                const isSelected = activeStep === item.step;
                return (
                  <button
                    key={item.step}
                    type="button"
                    onClick={() => setActiveStep(item.step)}
                    className={`py-1.5 px-2 rounded-full text-[11px] font-bold flex items-center justify-center gap-1.5 transition-all ${
                      isSelected
                        ? 'bg-[#1a1630] text-amber-200 border border-[#d4e157] shadow-[0_0_12px_rgba(212,225,87,0.2)]'
                        : 'bg-[#19172b] text-zinc-300 border border-white/10 hover:border-white/25'
                    }`}
                  >
                    <span className="inline-flex items-center justify-center w-4 h-4 rounded bg-blue-500 text-white text-[10px] font-extrabold leading-none">
                      {item.badge}
                    </span>
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Primary Gradient Link Button -> https://arolinks.com/NdxId */}
            <a
              href={KEY_VERIFY_URL}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setActiveStep(2)}
              className="w-full py-3.5 px-4 mb-3 rounded-2xl bg-gradient-to-r from-[#d4e66b] via-[#b08bf4] to-[#9333ea] hover:brightness-110 text-white font-extrabold text-sm flex items-center justify-center gap-2 shadow-[0_8px_24px_rgba(147,51,234,0.35)] border border-white/25 btn-click-effect transition-all"
            >
              <span aria-hidden="true">🔗✨</span>
              <span>Get Verification Key</span>
            </a>

            {/* Inline Error or Paste Confirmation */}
            {error && (
              <div className="mb-3 px-3 py-2 rounded-xl bg-rose-500/15 border border-rose-500/35 text-rose-200 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                <span>{error}</span>
              </div>
            )}
            {pasteNotice && !error && (
              <div className="mb-3 px-3 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-emerald-200 text-xs text-center font-medium">
                {pasteNotice}
              </div>
            )}

            {/* Key Input + Paste + Exit / Verify & Unlock */}
            <form onSubmit={handleSubmit} className="space-y-3">
              <div className="relative flex items-center rounded-2xl bg-[#100d1f] border border-cyan-400/70 focus-within:border-cyan-300 shadow-[0_0_16px_rgba(34,211,238,0.14)] px-3 py-1">
                <KeyRound className="w-4 h-4 text-amber-400 shrink-0 mr-2.5" />
                <input
                  type="text"
                  autoFocus
                  placeholder="Enter your key..."
                  value={keyInput}
                  onChange={(e) => {
                    setKeyInput(e.target.value);
                    setActiveStep(3);
                    if (error) setError(null);
                  }}
                  className="w-full bg-transparent text-white text-sm py-2 pr-2 placeholder:text-zinc-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handlePaste}
                  className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-bold text-teal-300 hover:text-teal-200 hover:bg-white/5 shrink-0 transition-colors"
                >
                  <ClipboardPaste className="w-3.5 h-3.5" />
                  <span>Paste</span>
                </button>
              </div>

              <div className="grid grid-cols-12 gap-2.5">
                <button
                  type="button"
                  onClick={onClose}
                  className="col-span-4 py-3 px-3 rounded-2xl bg-[#252638] hover:bg-[#31334a] border border-white/10 text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition-colors"
                >
                  <X className="w-4 h-4 text-rose-400" />
                  <span>Exit</span>
                </button>

                <button
                  type="submit"
                  className="col-span-8 py-3 px-4 rounded-2xl bg-gradient-to-r from-[#c026d3] via-[#f43f5e] to-[#fb923c] hover:brightness-110 text-white text-xs sm:text-sm font-extrabold flex items-center justify-center gap-1.5 shadow-[0_6px_24px_rgba(244,63,94,0.4)] border border-white/20 btn-click-effect transition-all"
                >
                  <Zap className="w-4 h-4 fill-amber-300 text-amber-300" />
                  <span>Verify &amp; Unlock</span>
                </button>
              </div>
            </form>

            {/* Bottom Trust Bar */}
            <div className="mt-3.5 pt-1 flex items-center justify-center gap-3 text-[11px] font-medium text-zinc-400">
              <span className="inline-flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5 text-rose-400" />
                <span>Secure</span>
              </span>
              <span className="text-zinc-600">•</span>
              <span className="inline-flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-zinc-300" />
                <span>24H Access</span>
              </span>
              <span className="text-zinc-600">•</span>
              <span className="inline-flex items-center gap-1">
                <Zap className="w-3.5 h-3.5 text-amber-400" />
                <span>Instant</span>
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
