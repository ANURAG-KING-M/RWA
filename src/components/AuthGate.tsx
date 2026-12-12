import React from 'react';
import { APP_ICON } from '../utils/helpers.ts';
import type { UserSession } from '../types.ts';
import { AuthCardContent, type LoginSuccessPayload } from './LoginModal.tsx';

interface AuthGateProps {
  session: UserSession | null;
  enrolledCount: number;
  localEnrolledIds: string[];
  onLoginSuccess: (payload: LoginSuccessPayload) => void;
  onSyncNow: () => Promise<void>;
  onLogout: () => Promise<void>;
}

export const AuthGate: React.FC<AuthGateProps> = ({
  session,
  enrolledCount,
  localEnrolledIds,
  onLoginSuccess,
  onSyncNow,
  onLogout
}) => {
  return (
    <div className="min-h-screen w-full page-bg text-zinc-100 flex flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-md">
        <div className="flex flex-col items-center text-center mb-6">
          <div className="w-12 h-12 rounded-2xl overflow-hidden bg-white/10 ring-1 ring-white/15 mb-3">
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
          <h1 className="font-heading font-bold text-lg tracking-[0.16em] text-[#f3d18d] uppercase">
            Rojgar With Ankit
          </h1>
        </div>

        <div className="bg-[#0d0f15] border border-white/10 rounded-3xl p-6 sm:p-7 shadow-2xl">
          <AuthCardContent
            session={session}
            enrolledCount={enrolledCount}
            localEnrolledIds={localEnrolledIds}
            onLoginSuccess={onLoginSuccess}
            onSyncNow={onSyncNow}
            onLogout={onLogout}
            isGate={true}
          />
        </div>
      </div>
    </div>
  );
};
