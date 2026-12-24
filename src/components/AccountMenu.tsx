import React, { useEffect, useRef, useState } from 'react';
import { History, LogIn, LogOut, MailCheck, RefreshCw } from 'lucide-react';
import { useFirebaseAuth } from './FirebaseProvider';

interface AccountMenuProps {
  onOpenHistory: () => void;
}

export const AccountMenu: React.FC<AccountMenuProps> = ({ onOpenHistory }) => {
  const {
    user,
    authReady,
    isSigningIn,
    openAuthModal,
    resendVerificationEmail,
    refreshUserProfile,
    signOutUser,
  } = useFirebaseAuth();
  const [open, setOpen] = useState(false);
  const [verifyMsg, setVerifyMsg] = useState<string | null>(null);
  const [checkingVerify, setCheckingVerify] = useState(false);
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
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          disabled={isSigningIn}
          onClick={() => openAuthModal('signup')}
          className="hidden sm:inline-flex h-8 items-center whitespace-nowrap shrink-0 rounded-lg border border-[#2A303D] bg-transparent px-3 text-xs font-medium text-[#D2D6DF] transition-colors hover:border-[#3A4150] hover:text-[#ECEEF2] disabled:opacity-50"
        >
          Criar conta
        </button>
        <button
          type="button"
          disabled={isSigningIn}
          onClick={() => openAuthModal('login')}
          className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-[#2A303D] bg-[#15181F] px-3 text-xs font-medium text-[#ECEEF2] transition-colors hover:border-[#3A4150] hover:bg-[#1B1F28] disabled:opacity-50"
        >
          <LogIn className="h-3.5 w-3.5 text-[#9AA1B2]" />
          {isSigningIn ? 'Entrando…' : 'Entrar'}
        </button>
      </div>
    );
  }

  const initial = (user.displayName || user.email || 'U').trim().charAt(0).toUpperCase();

  return (
    <div ref={menuRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => {
          setVerifyMsg(null);
          setOpen((v) => !v);
        }}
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
          className="absolute right-0 mt-2 w-64 rounded-xl border border-[#2A303D] bg-[#15181F] p-1.5 shadow-2xl"
        >
          <div className="border-b border-[#252A35] px-3 py-2.5">
            <p className="truncate text-xs font-semibold text-[#ECEEF2]">
              {user.displayName || 'Minha conta'}
            </p>
            <p className="truncate text-[11px] text-[#9AA1B2]">{user.email}</p>
          </div>

          {!user.emailVerified && (
            <div className="mx-1 mt-1.5 rounded-lg border border-[#E59A34]/35 bg-[#E59A34]/10 p-2.5 text-[11px] text-[#FCE7C6]">
              <p className="leading-snug">
                Confirme seu e-mail para liberar presets e arquivos na nuvem.
              </p>
              <div className="mt-2 flex items-center gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    const res = await resendVerificationEmail();
                    setVerifyMsg(res.ok ? 'E-mail reenviado!' : res.error || 'Erro ao reenviar.');
                  }}
                  className="inline-flex items-center gap-1 rounded bg-[#E59A34] px-2 py-1 font-semibold text-[#0E1014] hover:bg-[#F0AB4C]"
                >
                  <MailCheck className="h-3 w-3" />
                  Reenviar
                </button>
                <button
                  type="button"
                  disabled={checkingVerify}
                  onClick={async () => {
                    setCheckingVerify(true);
                    await refreshUserProfile();
                    setCheckingVerify(false);
                  }}
                  className="inline-flex items-center gap-1 rounded border border-[#2A303D] bg-[#15181F] px-2 py-1 text-[#ECEEF2] hover:bg-[#1E232D] disabled:opacity-50"
                >
                  <RefreshCw className={`h-3 w-3 ${checkingVerify ? 'animate-spin' : ''}`} />
                  Já confirmei
                </button>
              </div>
              {verifyMsg && <p className="mt-1.5 text-[10px] text-[#9CE2CE]">{verifyMsg}</p>}
            </div>
          )}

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
