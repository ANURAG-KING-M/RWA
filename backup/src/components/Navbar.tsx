import React from 'react';
import { APP_ICON } from '../utils/helpers.ts';
import type { UserSession } from '../types.ts';

interface NavbarProps {
  currentTab: 'new' | 'wishlist';
  onSelectTab: (tab: 'new' | 'wishlist') => void;
  enrolledCount: number;
  totalBatchCount: number;
  onGoHome: () => void;
  isInsideCourse: boolean;
  session: UserSession | null;
  onOpenLoginModal: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  currentTab,
  onSelectTab,
  enrolledCount,
  onGoHome,
  isInsideCourse,
  session,
  onOpenLoginModal
}) => {
  return (
    <header className="sticky top-0 z-40 w-full nav-glass">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 min-h-14 sm:min-h-16 py-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        {/* Brand Lockup: App Icon + Rojgar With Ankit */}
        <button
          onClick={onGoHome}
          className="flex items-center gap-2.5 sm:gap-3 text-left focus:outline-none whitespace-nowrap shrink-0"
        >
          <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg overflow-hidden bg-white/10 ring-1 ring-white/15 shrink-0">
            <img
              src={APP_ICON}
              alt="Rojgar With Ankit"
              className="w-full h-full object-cover"
              referrerPolicy="no-referrer"
              onError={(e) => {
                (e.target as HTMLElement).style.display = 'none';
              }}
            />
          </div>
          <span className="font-heading font-bold text-sm sm:text-lg tracking-[0.12em] sm:tracking-[0.16em] text-[#f3d18d] uppercase whitespace-nowrap shrink-0">
            Rojgar With Ankit
          </span>
        </button>

        {/* Right Nav: Responsive single/wrapped links */}
        <nav className="flex items-center flex-wrap justify-end gap-3 sm:gap-6 min-w-0">
          {!isInsideCourse && (
            <button
              onClick={() => onSelectTab(currentTab === 'wishlist' ? 'new' : 'wishlist')}
              className={`text-[11px] sm:text-xs font-medium tracking-[0.1em] sm:tracking-[0.14em] uppercase transition-colors whitespace-nowrap shrink-0 ${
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
            onClick={onOpenLoginModal}
            className="text-[11px] sm:text-xs font-medium tracking-[0.1em] sm:tracking-[0.14em] uppercase text-zinc-400 hover:text-white transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5"
          >
            {session && (
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" aria-hidden="true" />
            )}
            <span className="max-w-[96px] sm:max-w-[140px] truncate">
              {session ? session.firstName || 'Account' : 'Login'}
            </span>
          </button>
        </nav>
      </div>
    </header>
  );
};
