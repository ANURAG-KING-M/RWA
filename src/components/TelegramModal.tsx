import React from 'react';
import { Send, X, CheckCircle, Bell, ArrowRight, ShieldCheck, MessageCircle } from 'lucide-react';
import { TELEGRAM_URL, WHATSAPP_URL, APP_ICON } from '../utils/helpers.ts';

interface TelegramModalProps {
  isOpen: boolean;
  onClose: () => void;
  isStartupGate?: boolean;
}

export const TelegramModal: React.FC<TelegramModalProps> = ({
  isOpen,
  onClose,
  isStartupGate = false
}) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-black/85 backdrop-blur-md animate-fadeIn">
      {/* Click outside backdrop */}
      <div className="absolute inset-0" onClick={onClose} />

      <div className="relative w-full max-w-md bg-[#0d0f15] border border-white/15 rounded-3xl p-6 sm:p-7 shadow-[0_24px_70px_-15px_rgba(0,0,0,0.9)] z-10 overflow-hidden max-h-[92vh] overflow-y-auto">
        {/* Subtle Ambient Glow */}
        <div className="absolute -top-24 left-1/2 -translate-x-1/2 w-56 h-48 bg-emerald-500/15 rounded-full blur-3xl pointer-events-none" />

        {/* Close icon */}
        <button
          type="button"
          onClick={onClose}
          className="absolute top-4 right-4 p-2 text-zinc-400 hover:text-white rounded-full bg-white/5 hover:bg-white/10 transition-colors z-20"
          aria-label="Close"
        >
          <X className="w-5 h-5" />
        </button>

        {/* Header with App Logo */}
        <div className="flex flex-col items-center text-center mt-2 mb-5">
          <div className="relative mb-4">
            <div className="w-20 h-20 rounded-2xl overflow-hidden ring-2 ring-white/15 bg-white/5 shadow-xl">
              <img
                src={APP_ICON}
                alt="Rojgar With Ankit"
                className="w-full h-full object-cover"
                referrerPolicy="no-referrer"
              />
            </div>
            <div className="absolute -bottom-2 -left-2 w-8 h-8 rounded-full bg-[#25D366] text-white flex items-center justify-center shadow-lg ring-2 ring-[#0d0f15]">
              <MessageCircle className="w-4 h-4" />
            </div>
            <div className="absolute -bottom-2 -right-2 w-8 h-8 rounded-full bg-[#229ED9] text-white flex items-center justify-center shadow-lg ring-2 ring-[#0d0f15]">
              <Send className="w-3.5 h-3.5" />
            </div>
          </div>

          <p className="text-[11px] font-bold tracking-[0.18em] uppercase text-emerald-400 mb-1.5">
            OFFICIAL CHANNELS
          </p>

          <h2 className="text-xl sm:text-2xl font-bold text-white tracking-tight font-heading">
            Join WhatsApp &amp; Telegram
          </h2>

          <p className="text-xs sm:text-sm text-zinc-400 mt-2 leading-relaxed">
            Get instant updates on new batch releases, daily class PDFs, exam alerts, and live lecture links.
          </p>
        </div>

        {/* Highlights */}
        <div className="space-y-2.5 mb-5 text-xs text-zinc-300 bg-[#131620] border border-white/[0.07] rounded-2xl p-4">
          <div className="flex items-center gap-2.5">
            <CheckCircle className="w-4 h-4 text-emerald-400 flex-shrink-0" />
            <span>Daily updated lecture PDFs &amp; handwritten class notes</span>
          </div>
          <div className="flex items-center gap-2.5">
            <Bell className="w-4 h-4 text-blue-400 flex-shrink-0" />
            <span>Fast notifications for all competitive exam batches</span>
          </div>
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-4 h-4 text-emerald-400 flex-shrink-0" />
            <span>Direct WhatsApp &amp; Telegram community updates</span>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="space-y-2.5">
          <a
            href={WHATSAPP_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full py-3.5 px-5 rounded-2xl font-bold text-sm text-white bg-[#16a34a] hover:bg-[#15803d] shadow-[0_6px_22px_rgba(22,163,74,0.35)] flex items-center justify-center gap-2.5 btn-click-effect transition-all"
          >
            <MessageCircle className="w-4 h-4" />
            <span>Join WhatsApp Channel</span>
            <ArrowRight className="w-4 h-4 ml-auto" />
          </a>

          <a
            href={TELEGRAM_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full py-3.5 px-5 rounded-2xl font-bold text-sm text-white bg-[#2563eb] hover:bg-[#1d4ed8] shadow-[0_6px_22px_rgba(37,99,235,0.35)] flex items-center justify-center gap-2.5 btn-click-effect transition-all"
          >
            <Send className="w-4 h-4" />
            <span>Join Telegram Channel</span>
            <ArrowRight className="w-4 h-4 ml-auto" />
          </a>

          <button
            type="button"
            onClick={onClose}
            className="w-full py-3 px-5 rounded-2xl font-semibold text-xs sm:text-sm text-zinc-200 hover:text-white bg-white/5 hover:bg-white/10 border border-white/10 transition-colors"
          >
            {isStartupGate ? 'Close & Continue to Login' : 'Close'}
          </button>
        </div>
      </div>
    </div>
  );
};
