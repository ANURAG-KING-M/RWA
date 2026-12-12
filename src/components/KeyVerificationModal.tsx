import React, { useState, useEffect } from 'react';
import {
  X,
  KeyRound,
  ExternalLink,
  ShieldCheck,
  AlertCircle,
  Play,
  Clock
} from 'lucide-react';
import { KEY_VERIFY_URL, verifyAndUnlockStudyKey } from '../utils/studyKeyAuth.ts';

interface KeyVerificationModalProps {
  isOpen: boolean;
  videoTitle?: string;
  onClose: () => void;
  onVerified: () => void;
}

export const KeyVerificationModal: React.FC<KeyVerificationModalProps> = ({
  isOpen,
  videoTitle,
  onClose,
  onVerified
}) => {
  const [keyInput, setKeyInput] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setKeyInput('');
      setError(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const res = verifyAndUnlockStudyKey(keyInput);
    if (!res.ok) {
      setError(res.error || 'Invalid Study Key.');
      return;
    }
    setError(null);
    onVerified();
  };

  return (
    <div className="fixed inset-0 z-[65] flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-fadeIn">
      <div className="absolute inset-0" onClick={onClose} />

      <div className="relative w-full max-w-md bg-[#0d0f15] border border-white/15 rounded-3xl p-6 sm:p-7 shadow-[0_24px_70px_-15px_rgba(0,0,0,0.9)] z-10 overflow-hidden">
        <button
          type="button"
          onClick={onClose}
          className="absolute top-4 right-4 p-2 text-zinc-400 hover:text-white rounded-full bg-white/5 hover:bg-white/10 transition-colors"
          aria-label="Close"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex flex-col items-center text-center mb-5">
          <div className="w-14 h-14 rounded-2xl bg-amber-500/15 border border-amber-400/30 flex items-center justify-center text-amber-400 mb-3">
            <KeyRound className="w-7 h-7" />
          </div>
          <p className="text-[11px] font-bold tracking-[0.18em] uppercase text-amber-400 mb-1">
            KEY VERIFICATION
          </p>
          <h2 className="text-xl font-bold text-white font-heading">
            Verify Key to Watch Video
          </h2>
          {videoTitle && (
            <p className="text-xs text-zinc-400 mt-1 line-clamp-2 max-w-sm">
              {videoTitle}
            </p>
          )}
        </div>

        <div className="bg-[#131620] border border-white/[0.08] rounded-2xl p-4 mb-4 space-y-3">
          <div className="flex items-start gap-2.5 text-xs text-zinc-300">
            <Clock className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>
              Once verified, all lectures and videos stay unlocked for <strong className="text-white">24 hours</strong>.
            </span>
          </div>

          <a
            href={KEY_VERIFY_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full py-3 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-2 shadow-[0_4px_18px_rgba(37,99,235,0.35)] transition-colors"
          >
            <ExternalLink className="w-4 h-4" />
            <span>Get Study Key (Verify Link)</span>
          </a>
          <p className="text-[11px] text-zinc-400 text-center">
            Open the link above, complete verification to get your key, then paste it below.
          </p>
        </div>

        {error && (
          <div className="mb-4 px-3.5 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-300 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">
              Enter Study Key
            </label>
            <div className="relative">
              <ShieldCheck className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                autoFocus
                placeholder="e.g. L2R-STUDY-Testbook 2319"
                value={keyInput}
                onChange={(e) => {
                  setKeyInput(e.target.value);
                  if (error) setError(null);
                }}
                className="w-full bg-[#131620] border border-white/[0.1] text-white text-sm rounded-xl pl-10 pr-3 py-2.5 placeholder:text-zinc-500 focus:outline-none focus:border-amber-400/50"
              />
            </div>
          </div>

          <div className="flex gap-2.5 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="py-3 px-4 rounded-xl bg-white/5 hover:bg-white/10 text-zinc-300 border border-white/10 text-xs font-semibold transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="flex-1 py-3 px-4 rounded-xl bg-white hover:bg-zinc-100 text-[#07080c] text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-colors"
            >
              <Play className="w-4 h-4 fill-current" />
              <span>Verify &amp; Watch</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
