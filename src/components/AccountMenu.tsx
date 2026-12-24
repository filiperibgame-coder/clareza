import React, { useEffect, useRef, useState } from 'react';
import { History, LogIn, LogOut } from 'lucide-react';
import { useFirebaseAuth } from './FirebaseProvider';

interface AccountMenuProps {
  onOpenHistory: () => void;
}

export const AccountMenu: React.FC<AccountMenuProps> = ({ onOpenHistory }) => {
  const { user, authReady, isSigningIn, signInWithGoogle, signOutUser } = useFirebaseAuth();
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  if (!authReady) {
    return <div className="h-8 w-8 shrink-0" aria-hidden="true" />;
  }

  if (!user) {
    return (
      <button
        type="button"
        disabled={isSigningIn}
        onClick={() => void signInWithGoogle()}
        className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-[#2A303D] bg-[#15181F] px-3 text-xs font-medium text-[#ECEEF2] transition-colors hover:border-[#3A4150] hover:bg-[#1B1F28] disabled:opacity-50"
      >
        <LogIn className="h-3.5 w-3.5 text-[#9AA1B2]" />
        {isSigningIn ? 'Entrando…' : 'Entrar'}
      </button>
    );
  }

  const initial = (user.displayName || user.email || 'U').trim().charAt(0).toUpperCase();

  return (
    <div ref={menuRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label="Abrir menu da conta"
        className="flex h-8 w-8 items-center justify-center overflow-hidden rounded-full border border-[#2E3442] bg-[#1B1F28] text-xs font-semibold text-[#ECEEF2] transition-colors hover:border-[#E59A34]/70"
      >
        {user.photoURL ? (
          <img
            src={user.photoURL}
            alt={user.displayName || 'Conta'}
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover"
          />
        ) : (
          initial
        )}
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 mt-2 w-60 rounded-xl border border-[#2A303D] bg-[#15181F] p-1.5 shadow-2xl"
        >
          <div className="border-b border-[#252A35] px-3 py-2.5">
            <p className="truncate text-xs font-semibold text-[#ECEEF2]">
              {user.displayName || 'Conta Google'}
            </p>
            <p className="truncate text-[11px] text-[#9AA1B2]">{user.email}</p>
          </div>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onOpenHistory();
            }}
            className="mt-1 flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-[#D2D6DF] transition-colors hover:bg-[#1E232D] hover:text-[#ECEEF2]"
          >
            <History className="h-3.5 w-3.5 text-[#9AA1B2]" />
            Histórico na nuvem
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              void signOutUser();
            }}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-[#F08E77] transition-colors hover:bg-[#E06D53]/10"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sair
          </button>
        </div>
      )}
    </div>
  );
};
