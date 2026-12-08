import React from 'react';
import { APP_ICON } from '../utils/helpers.ts';

interface NavbarProps {
  currentTab: 'new' | 'wishlist';
  onSelectTab: (tab: 'new' | 'wishlist') => void;
  enrolledCount: number;
  totalBatchCount: number;
  onOpenTelegramModal: () => void;
  onGoHome: () => void;
  isInsideCourse: boolean;
  onOpenAboutModal: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  currentTab,
  onSelectTab,
  enrolledCount,
  onOpenTelegramModal,
  onGoHome,
  isInsideCourse,
  onOpenAboutModal
}) => {
  return (
    <header className="sticky top-0 z-40 nav-glass">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-4">
        {/* Brand Lockup: App Icon + L2R STUDY */}
        <button
          onClick={onGoHome}
          className="flex items-center gap-3 text-left focus:outline-none whitespace-nowrap shrink-0"
        >
          <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg overflow-hidden bg-white/10 ring-1 ring-white/15 shrink-0">
            <img
              src={APP_ICON}
              alt="L2R STUDY"
              className="w-full h-full object-cover"
              referrerPolicy="no-referrer"
              onError={(e) => {
                (e.target as HTMLElement).style.display = 'none';
              }}
            />
          </div>
          <span className="font-heading font-bold text-base sm:text-lg tracking-[0.18em] text-[#f3d18d] uppercase whitespace-nowrap shrink-0">
            L2R STUDY
          </span>
        </button>

        {/* Right Nav: Clean single-line links */}
        <div className="flex items-center gap-4 sm:gap-6 shrink-0">
          {!isInsideCourse && (
            <button
              onClick={() => onSelectTab(currentTab === 'wishlist' ? 'new' : 'wishlist')}
              className={`text-xs font-medium tracking-[0.14em] uppercase transition-colors whitespace-nowrap shrink-0 ${
                currentTab === 'wishlist' ? 'text-white' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {currentTab === 'wishlist'
                ? 'All Batches'
                : enrolledCount > 0
                ? `Enrolled (${enrolledCount})`
                : 'Enrolled'}
            </button>
          )}

          <button
            onClick={onOpenTelegramModal}
            className="hidden sm:inline-block text-xs font-medium tracking-[0.14em] uppercase text-zinc-400 hover:text-zinc-200 transition-colors whitespace-nowrap shrink-0"
          >
            Telegram
          </button>

          <button
            onClick={onOpenAboutModal}
            className="text-xs font-semibold tracking-[0.18em] uppercase text-zinc-300 hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            VIDYAGRAM
          </button>
        </div>
      </div>
    </header>
  );
};
