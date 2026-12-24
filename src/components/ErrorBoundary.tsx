import React from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'Erro inesperado ao processar o áudio.',
    };
  }

  componentDidCatch(error: Error): void {
    console.error('Clareza ErrorBoundary:', error);
  }

  private handleRecover = () => {
    this.setState({ hasError: false, message: '' });
  };

  private handleResetAndReload = () => {
    try {
      window.localStorage.removeItem('clareza_session_v2');
    } catch {
      // Ignore storage errors
    }
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#0E1014] px-6 text-[#ECEEF2]">
          <div className="w-full max-w-md rounded-xl border border-[#2A303D] bg-[#15181F] p-6">
            <h1 className="font-display text-xl font-semibold text-[#ECEEF2]">
              O Clareza precisou pausar
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-[#9AA1B2]">
              Ocorreu uma falha temporária durante o processamento (geralmente causada por falta de memória em arquivos muito longos). Seus ajustes salvos permanecem protegidos.
            </p>
            <p className="mt-3 rounded-lg bg-[#11141A] px-3 py-2 font-mono text-xs text-[#F08E77] break-words">
              {this.state.message}
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={this.handleRecover}
                className="rounded-lg bg-[#E59A34] px-4 py-2 text-xs font-semibold text-[#0E1014] hover:bg-[#F0AB4C]"
              >
                Tentar continuar
              </button>
              <button
                type="button"
                onClick={this.handleResetAndReload}
                className="rounded-lg border border-[#2E3442] bg-[#1B1F28] px-4 py-2 text-xs font-medium text-[#ECEEF2] hover:border-[#40485A]"
              >
                Recarregar limpo
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
