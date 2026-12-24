import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  User,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from 'firebase/auth';
import {
  FIREBASE_CONSOLE_UPGRADE_URL,
  auth,
  googleProvider,
  isQuotaExceededError,
} from '../firebase';
import { ensureUserProfile } from '../utils/cloudSync';
import { AuthModal, AuthModalMode } from './AuthModal';

interface AuthActionResult {
  ok: boolean;
  error?: string;
}

interface FirebaseContextValue {
  user: User | null;
  authReady: boolean;
  profileReady: boolean;
  isSigningIn: boolean;
  authError: string | null;
  clearAuthError: () => void;
  openAuthModal: (mode?: AuthModalMode) => void;
  signInWithGoogle: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<AuthActionResult>;
  signUpWithEmail: (
    name: string,
    email: string,
    password: string
  ) => Promise<AuthActionResult & { needsVerification?: boolean }>;
  sendPasswordReset: (email: string) => Promise<AuthActionResult>;
  resendVerificationEmail: () => Promise<AuthActionResult>;
  refreshUserProfile: () => Promise<void>;
  signOutUser: () => Promise<void>;
}

const FirebaseContext = createContext<FirebaseContextValue | null>(null);

function mapFirebaseAuthError(error: unknown, fallback: string): string {
  const code = (error as { code?: string })?.code ?? '';
  switch (code) {
    case 'auth/email-already-in-use':
      return 'Este e-mail já está cadastrado. Tente entrar ou recuperar sua senha.';
    case 'auth/invalid-email':
      return 'Endereço de e-mail inválido.';
    case 'auth/weak-password':
      return 'Senha muito fraca. Use pelo menos 6 caracteres.';
    case 'auth/invalid-credential':
    case 'auth/user-not-found':
    case 'auth/wrong-password':
      return 'E-mail ou senha incorretos.';
    case 'auth/too-many-requests':
      return 'Muitas tentativas seguidas. Aguarde alguns instantes e tente novamente.';
    case 'auth/operation-not-allowed':
      return 'Login por e-mail/senha ainda não foi ativado no Console do Firebase (Authentication > Sign-in method > E-mail/senha).';
    case 'auth/network-request-failed':
      return 'Falha de conexão. Verifique sua internet e tente novamente.';
    case 'auth/popup-blocked':
      return 'O navegador bloqueou a janela de login. Permita pop-ups para entrar com Google.';
    default:
      return fallback;
  }
}

export const FirebaseProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profileReady, setProfileReady] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<AuthModalMode>('login');

  const syncProfile = useCallback(async (nextUser: User | null) => {
    if (!nextUser) {
      setProfileReady(false);
      return;
    }

    if (!nextUser.emailVerified) {
      setProfileReady(false);
      setAuthError(
        'Confirme seu e-mail pelo link enviado à sua caixa de entrada para ativar a sincronização na nuvem.'
      );
      return;
    }

    try {
      await ensureUserProfile(nextUser);
      setProfileReady(true);
      setAuthError(null);
    } catch (err) {
      setProfileReady(false);
      if (isQuotaExceededError(err)) {
        setAuthError(
          `Limite diário gratuito do Firestore atingido. A cota reinicia à meia-noite (horário do Pacífico). Detalhes: ${FIREBASE_CONSOLE_UPGRADE_URL}`
        );
      } else {
        setAuthError(
          'Não foi possível sincronizar seu perfil na nuvem agora. Seus ajustes locais seguem salvos.'
        );
      }
    }
  }, []);

  useEffect(() => {
    let active = true;
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      if (!active) return;
      setUser(nextUser);
      setAuthReady(true);
      await syncProfile(nextUser);
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [syncProfile]);

  const openAuthModal = useCallback((mode: AuthModalMode = 'login') => {
    setAuthModalMode(mode);
    setAuthModalOpen(true);
  }, []);

  const signInWithGoogle = useCallback(async () => {
    setIsSigningIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
      setAuthModalOpen(false);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code ?? '';
      if (code !== 'auth/popup-closed-by-user' && code !== 'auth/cancelled-popup-request') {
        setAuthError(mapFirebaseAuthError(err, 'Não foi possível entrar com Google. Tente novamente.'));
      }
    } finally {
      setIsSigningIn(false);
    }
  }, []);

  const signInWithEmail = useCallback(async (email: string, password: string): Promise<AuthActionResult> => {
    setIsSigningIn(true);
    setAuthError(null);
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
      setAuthModalOpen(false);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: mapFirebaseAuthError(err, 'E-mail ou senha incorretos.') };
    } finally {
      setIsSigningIn(false);
    }
  }, []);

  const signUpWithEmail = useCallback(
    async (
      name: string,
      email: string,
      password: string
    ): Promise<AuthActionResult & { needsVerification?: boolean }> => {
      setIsSigningIn(true);
      setAuthError(null);
      try {
        const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
        const cleanName = name.trim().slice(0, 100);
        if (cleanName) {
          try {
            await updateProfile(cred.user, { displayName: cleanName });
          } catch {
            // Non-blocking profile display name update
          }
        }
        try {
          await sendEmailVerification(cred.user);
        } catch {
          // User can resend verification from AccountMenu
        }
        setUser(auth.currentUser);
        setAuthModalOpen(false);
        return { ok: true, needsVerification: true };
      } catch (err) {
        return { ok: false, error: mapFirebaseAuthError(err, 'Não foi possível criar a conta.') };
      } finally {
        setIsSigningIn(false);
      }
    },
    []
  );

  const sendPasswordReset = useCallback(async (email: string): Promise<AuthActionResult> => {
    try {
      await sendPasswordResetEmail(auth, email.trim());
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: mapFirebaseAuthError(err, 'Não foi possível enviar o e-mail de recuperação.'),
      };
    }
  }, []);

  const resendVerificationEmail = useCallback(async (): Promise<AuthActionResult> => {
    const current = auth.currentUser;
    if (!current) return { ok: false, error: 'Nenhuma conta conectada.' };
    try {
      await sendEmailVerification(current);
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: mapFirebaseAuthError(err, 'Não foi possível reenviar o e-mail agora.'),
      };
    }
  }, []);

  const refreshUserProfile = useCallback(async () => {
    const current = auth.currentUser;
    if (!current) return;
    try {
      await current.reload();
      await current.getIdToken(true);
      setUser(auth.currentUser);
      await syncProfile(auth.currentUser);
    } catch {
      setAuthError('Não foi possível atualizar o status de verificação agora.');
    }
  }, [syncProfile]);

  const signOutUser = useCallback(async () => {
    setAuthError(null);
    try {
      await signOut(auth);
      setProfileReady(false);
    } catch {
      setAuthError('Erro ao sair da conta.');
    }
  }, []);

  return (
    <FirebaseContext.Provider
      value={{
        user,
        authReady,
        profileReady,
        isSigningIn,
        authError,
        clearAuthError: () => setAuthError(null),
        openAuthModal,
        signInWithGoogle,
        signInWithEmail,
        signUpWithEmail,
        sendPasswordReset,
        resendVerificationEmail,
        refreshUserProfile,
        signOutUser,
      }}
    >
      {children}
      <AuthModal
        open={authModalOpen}
        initialMode={authModalMode}
        onClose={() => setAuthModalOpen(false)}
      />
    </FirebaseContext.Provider>
  );
};

export function useFirebaseAuth(): FirebaseContextValue {
  const ctx = useContext(FirebaseContext);
  if (!ctx) {
    throw new Error('useFirebaseAuth must be used inside FirebaseProvider');
  }
  return ctx;
}
