import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, Loader2, X } from 'lucide-react';
import { useFirebaseAuth } from './FirebaseProvider';

export type AuthModalMode = 'login' | 'signup' | 'reset';

interface AuthModalProps {
  open: boolean;
  initialMode: AuthModalMode;
  onClose: () => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({ open, initialMode, onClose }) => {
  const {
    user,
    isSigningIn,
    signInWithGoogle,
    signInWithEmail,
    signUpWithEmail,
    sendPasswordReset,
  } = useFirebaseAuth();

  const [mode, setMode] = useState<AuthModalMode>(initialMode);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setMode(initialMode);
      setFormError(null);
      setFormSuccess(null);
      setPassword('');
      setConfirmPassword('');
      setShowPassword(false);
    }
  }, [open, initialMode]);

  useEffect(() => {
    if (open && user) {
      onClose();
    }
  }, [open, user, onClose]);

  useEffect(() => {
    if (!open) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [open, onClose]);

  if (!open) return null;

  const busy = submitting || isSigningIn;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFormSuccess(null);

    const cleanEmail = email.trim();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setFormError('Informe um endereço de e-mail válido.');
      return;
    }

    if (mode === 'reset') {
      setSubmitting(true);
      const res = await sendPasswordReset(cleanEmail);
      setSubmitting(false);
      if (res.ok) {
        setFormSuccess('Enviamos um link de redefinição para o seu e-mail.');
      } else {
        setFormError(res.error || 'Não foi possível enviar o e-mail de redefinição.');
      }
      return;
    }

    if (mode === 'signup') {
      const cleanName = name.trim();
      if (cleanName.length < 2) {
        setFormError('Informe seu nome (mínimo de 2 caracteres).');
        return;
      }
      if (password.length < 6) {
        setFormError('A senha deve ter pelo menos 6 caracteres.');
        return;
      }
      if (password !== confirmPassword) {
        setFormError('As senhas não coincidem.');
        return;
      }

      setSubmitting(true);
      const res = await signUpWithEmail(cleanName, cleanEmail, password);
      setSubmitting(false);
      if (res.ok) {
        setFormSuccess(
          'Conta criada! Enviamos um link de confirmação para o seu e-mail para liberar a sincronização na nuvem.'
        );
      } else {
        setFormError(res.error || 'Não foi possível criar a conta.');
      }
      return;
    }

    if (!password) {
      setFormError('Digite sua senha.');
      return;
    }

    setSubmitting(true);
    const res = await signInWithEmail(cleanEmail, password);
    setSubmitting(false);
    if (!res.ok) {
      setFormError(res.error || 'E-mail ou senha inválidos.');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4 py-6 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-2xl border border-[#2A303D] bg-[#15181F] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="auth-modal-title" className="font-display text-xl font-semibold text-[#ECEEF2]">
              {mode === 'signup'
                ? 'Criar conta no Clareza'
                : mode === 'reset'
                  ? 'Recuperar senha'
                  : 'Entrar no Clareza'}
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[#9AA1B2]">
              {mode === 'signup'
                ? 'Salve seus presets personalizados e arquivos na nuvem em qualquer dispositivo.'
                : mode === 'reset'
                  ? 'Digite o e-mail da sua conta para receber o link de redefinição.'
                  : 'Acesse seus perfis de áudio e histórico sincronizados.'}
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Fechar janela de conta"
            className="rounded-lg p-1 text-[#9AA1B2] transition-colors hover:bg-[#1E232D] hover:text-[#ECEEF2] disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {mode !== 'reset' && (
          <div className="mt-5 grid grid-cols-2 gap-1 rounded-lg border border-[#252A35] bg-[#0E1014] p-1 text-xs font-medium">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setMode('login');
                setFormError(null);
                setFormSuccess(null);
              }}
              className={`rounded-md py-2 transition-colors ${
                mode === 'login'
                  ? 'bg-[#252A35] text-[#ECEEF2]'
                  : 'text-[#697082] hover:text-[#D2D6DF]'
              }`}
            >
              Entrar
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setMode('signup');
                setFormError(null);
                setFormSuccess(null);
              }}
              className={`rounded-md py-2 transition-colors ${
                mode === 'signup'
                  ? 'bg-[#E59A34]/20 text-[#E59A34]'
                  : 'text-[#697082] hover:text-[#D2D6DF]'
              }`}
            >
              Criar conta
            </button>
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 flex flex-col gap-3.5">
          {mode === 'signup' && (
            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-[#D2D6DF]">Nome</span>
              <input
                type="text"
                autoComplete="name"
                maxLength={100}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Seu nome"
                disabled={busy}
                className="w-full rounded-lg border border-[#2A303D] bg-[#0E1014] px-3 py-2.5 text-sm text-[#ECEEF2] placeholder-[#555C6E] focus:border-[#E59A34] focus:outline-none disabled:opacity-60"
              />
            </label>
          )}

          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-[#D2D6DF]">E-mail</span>
            <input
              type="email"
              autoComplete="email"
              maxLength={200}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="voce@exemplo.com"
              disabled={busy}
              className="w-full rounded-lg border border-[#2A303D] bg-[#0E1014] px-3 py-2.5 text-sm text-[#ECEEF2] placeholder-[#555C6E] focus:border-[#E59A34] focus:outline-none disabled:opacity-60"
            />
          </label>

          {mode !== 'reset' && (
            <label className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#D2D6DF]">Senha</span>
                {mode === 'login' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setMode('reset');
                      setFormError(null);
                      setFormSuccess(null);
                    }}
                    className="text-[11px] text-[#9AA1B2] hover:text-[#E59A34]"
                  >
                    Esqueci minha senha
                  </button>
                )}
              </div>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  maxLength={128}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'signup' ? 'Mínimo 6 caracteres' : 'Sua senha'}
                  disabled={busy}
                  className="w-full rounded-lg border border-[#2A303D] bg-[#0E1014] py-2.5 pl-3 pr-10 text-sm text-[#ECEEF2] placeholder-[#555C6E] focus:border-[#E59A34] focus:outline-none disabled:opacity-60"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#697082] hover:text-[#D2D6DF]"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </label>
          )}

          {mode === 'signup' && (
            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-[#D2D6DF]">Confirmar senha</span>
              <input
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                maxLength={128}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Repita sua senha"
                disabled={busy}
                className="w-full rounded-lg border border-[#2A303D] bg-[#0E1014] px-3 py-2.5 text-sm text-[#ECEEF2] placeholder-[#555C6E] focus:border-[#E59A34] focus:outline-none disabled:opacity-60"
              />
            </label>
          )}

          {formError && (
            <p
              role="alert"
              className="rounded-lg border border-[#E06D53]/40 bg-[#E06D53]/10 px-3 py-2 text-xs leading-relaxed text-[#F5B0A1]"
            >
              {formError}
            </p>
          )}

          {formSuccess && (
            <p
              role="status"
              className="rounded-lg border border-[#4EB89A]/40 bg-[#4EB89A]/10 px-3 py-2 text-xs leading-relaxed text-[#9CE2CE]"
            >
              {formSuccess}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="mt-1 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#E59A34] px-4 py-2.5 text-sm font-semibold text-[#0E1014] transition-colors hover:bg-[#F0AB4C] disabled:opacity-60"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
            {mode === 'signup'
              ? 'Criar conta'
              : mode === 'reset'
                ? 'Enviar link de redefinição'
                : 'Entrar'}
          </button>

          {mode === 'reset' && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setMode('login');
                setFormError(null);
                setFormSuccess(null);
              }}
              className="text-center text-xs text-[#9AA1B2] hover:text-[#ECEEF2]"
            >
              Voltar para entrar
            </button>
          )}
        </form>

        {mode !== 'reset' && (
          <>
            <div className="my-4 flex items-center gap-3">
              <div className="h-px flex-1 bg-[#252A35]" />
              <span className="text-[11px] text-[#697082]">ou</span>
              <div className="h-px flex-1 bg-[#252A35]" />
            </div>

            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setFormError(null);
                setFormSuccess(null);
                const res = await signInWithGoogle();
                if (!res.ok && res.error) {
                  setFormError(res.error);
                }
              }}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-[#2A303D] bg-[#1B1F28] px-4 py-2.5 text-sm font-medium text-[#ECEEF2] transition-colors hover:border-[#3A4150] hover:bg-[#222733] disabled:opacity-60"
            >
              {isSigningIn && <Loader2 className="h-4 w-4 animate-spin" />}
              Continuar com Google
            </button>
          </>
        )}
      </div>
    </div>
  );
};
