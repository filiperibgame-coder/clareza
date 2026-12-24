import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { User, onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import {
  FIREBASE_CONSOLE_UPGRADE_URL,
  auth,
  googleProvider,
  isQuotaExceededError,
} from '../firebase';
import { ensureUserProfile } from '../utils/cloudSync';

interface FirebaseContextValue {
  user: User | null;
  authReady: boolean;
  profileReady: boolean;
  isSigningIn: boolean;
  authError: string | null;
  clearAuthError: () => void;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
}

const FirebaseContext = createContext<FirebaseContextValue | null>(null);

export const FirebaseProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profileReady, setProfileReady] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      if (!active) return;
      setUser(nextUser);
      setAuthReady(true);

      if (!nextUser) {
        setProfileReady(false);
        return;
      }

      if (!nextUser.emailVerified) {
        setProfileReady(false);
        setAuthError('Sua conta Google precisa estar com e-mail verificado para sincronizar na nuvem.');
        return;
      }

      try {
        await ensureUserProfile(nextUser);
        if (active) {
          setProfileReady(true);
          setAuthError(null);
        }
      } catch (err) {
        if (!active) return;
        setProfileReady(false);
        if (isQuotaExceededError(err)) {
          setAuthError(
            `Limite diário gratuito do Firestore atingido. A cota reinicia à meia-noite (horário do Pacífico). Detalhes: ${FIREBASE_CONSOLE_UPGRADE_URL}`
          );
        } else {
          setAuthError('Não foi possível sincronizar seu perfil na nuvem agora. Seus ajustes locais seguem salvos.');
        }
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const signInWithGoogle = useCallback(async () => {
    setIsSigningIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        // User closed popup intentionally; no error banner needed
      } else if (code === 'auth/popup-blocked') {
        setAuthError('O navegador bloqueou a janela de login. Permita pop-ups para entrar com Google.');
      } else {
        setAuthError('Não foi possível entrar com Google. Tente novamente.');
      }
    } finally {
      setIsSigningIn(false);
    }
  }, []);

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
        signInWithGoogle,
        signOutUser,
      }}
    >
      {children}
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
