import React, { useState } from 'react';
import {
  ArrowLeft,
  Settings,
  User,
  Hammer,
  Phone,
  Volume2,
  VolumeX,
  AlertTriangle,
  Trash2,
  X,
  LogOut,
  ShieldAlert,
} from 'lucide-react';
import { CurrentUser, UserRole } from '../types';
import { sounds, speakAloud, isAudioMuted, toggleAudioMute } from '../utils/audio';
import { supabase } from '../utils/supabase';

interface SettingsPageProps {
  currentUser: CurrentUser;
  currentRole: UserRole;
  artisanId?: string;
  onBack: () => void;
  onLogout: () => void;
  onAccountDeleted: () => void;
}

export const SettingsPage: React.FC<SettingsPageProps> = ({
  currentUser,
  currentRole,
  artisanId,
  onBack,
  onLogout,
  onAccountDeleted,
}) => {
  const [muted, setMuted] = useState(isAudioMuted());
  const [deleteStep, setDeleteStep] = useState<0 | 1 | 2>(0);
  const [confirmInput, setConfirmInput] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const handleToggleMute = () => {
    sounds.playClick();
    const newMuted = toggleAudioMute();
    setMuted(newMuted);
    if (!newMuted) {
      speakAloud("Son réactivé.");
    }
  };

  const openDeleteModal = () => {
    sounds.playClick();
    setDeleteError(null);
    setConfirmInput('');
    setDeleteStep(1);
    speakAloud(
      "Attention. Tu es sur le point de supprimer ton compte EFA EDO définitivement. Cette action est irréversible."
    );
  };

  const closeDeleteModal = () => {
    if (isDeleting) return;
    sounds.playClick();
    setDeleteStep(0);
    setConfirmInput('');
    setDeleteError(null);
  };

  const handleConfirmDeleteAccount = async () => {
    if (confirmInput.trim() !== 'SUPPRIMER') return;

    setIsDeleting(true);
    setDeleteError(null);
    sounds.playClick();

    try {
      if (!supabase) {
        setDeleteError("Service indisponible. Vérifie ta connexion internet.");
        setIsDeleting(false);
        return;
      }

      const { data, error } = await supabase.functions.invoke('delete-account', {
        body: {
          confirmation: 'SUPPRIMER',
          accountId: currentUser.id,
          artisanId: artisanId || currentUser.artisanId || '',
          phone: currentUser.phone,
        },
      });

      if (error || !data?.success) {
        const msg =
          data?.error ||
          error?.message ||
          "Impossible de supprimer le compte pour le moment. Réessaie.";
        setDeleteError(msg);
        setIsDeleting(false);
        return;
      }

      // SignOut + nettoyage complet localStorage + redirection accueil avec message
      try {
        await supabase.auth.signOut();
      } catch {
        // ignore if phone-only session
      }

      onAccountDeleted();
    } catch (err) {
      setDeleteError(
        err instanceof Error
          ? err.message
          : "Erreur réseau lors de la suppression du compte."
      );
      setIsDeleting(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto pb-28 space-y-6">
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-3">
        <button
          onClick={() => {
            sounds.playClick();
            onBack();
          }}
          className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-2xl bg-white border border-slate-200 hover:bg-slate-100 text-slate-800 font-bold text-sm shadow-xs active:scale-95 transition-all cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Retour</span>
        </button>

        <div className="flex items-center gap-2">
          <div className="w-9 h-9 rounded-xl bg-slate-900 text-amber-400 flex items-center justify-center shadow-xs">
            <Settings className="w-5 h-5" />
          </div>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900">
            Paramètres
          </h1>
        </div>

        <div className="w-20" />
      </div>

      {/* Infos Compte */}
      <section className="bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-12 h-12 rounded-2xl bg-amber-400/20 text-amber-700 flex items-center justify-center shrink-0">
              {currentRole === 'artisan' ? (
                <Hammer className="w-6 h-6" />
              ) : (
                <User className="w-6 h-6" />
              )}
            </div>
            <div className="min-w-0">
              <h2 className="font-black text-lg text-slate-900 truncate">
                {currentUser.name || 'Mon compte EFA EDO'}
              </h2>
              <p className="text-xs font-bold text-slate-500 flex items-center gap-1.5 mt-0.5">
                <Phone className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>{currentUser.phone || 'Non renseigné'}</span>
              </p>
            </div>
          </div>

          <span
            className={`text-xs font-black px-3 py-1 rounded-full shrink-0 ${
              currentRole === 'artisan'
                ? 'bg-amber-100 text-amber-900 border border-amber-300'
                : 'bg-emerald-100 text-emerald-900 border border-emerald-300'
            }`}
          >
            {currentRole === 'artisan' ? 'Compte Artisan' : 'Compte Client'}
          </span>
        </div>
      </section>

      {/* Préférences simples */}
      <section className="bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-3">
        <h2 className="text-sm font-black uppercase tracking-wider text-slate-500 mb-2">
          Préférences
        </h2>

        <button
          onClick={handleToggleMute}
          className="w-full p-4 rounded-2xl bg-slate-50 hover:bg-slate-100 border border-slate-200 flex items-center justify-between transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-3">
            {muted ? (
              <VolumeX className="w-5 h-5 text-rose-500" />
            ) : (
              <Volume2 className="w-5 h-5 text-amber-600" />
            )}
            <div className="text-left">
              <span className="block text-sm font-extrabold text-slate-900">
                Assistance vocale & sons
              </span>
              <span className="block text-xs font-medium text-slate-500">
                {muted ? 'Son coupé actuellement' : 'Voix et effets activés'}
              </span>
            </div>
          </div>
          <span
            className={`text-xs font-black px-3 py-1 rounded-xl ${
              muted
                ? 'bg-rose-100 text-rose-700'
                : 'bg-emerald-100 text-emerald-800'
            }`}
          >
            {muted ? 'Désactivé' : 'Activé'}
          </span>
        </button>

        <button
          onClick={() => {
            sounds.playClick();
            onLogout();
          }}
          className="w-full p-4 rounded-2xl bg-slate-50 hover:bg-slate-100 border border-slate-200 flex items-center justify-between transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-3">
            <LogOut className="w-5 h-5 text-slate-700" />
            <div className="text-left">
              <span className="block text-sm font-extrabold text-slate-900">
                Se déconnecter
              </span>
              <span className="block text-xs font-medium text-slate-500">
                Ferme simplement ta session sans supprimer tes données
              </span>
            </div>
          </div>
        </button>
      </section>

      {/* Zone dangereuse : tout en bas, visible pour ARTISAN et CLIENT */}
      <section className="bg-rose-50/70 rounded-3xl border-2 border-rose-200 p-5 sm:p-6 shadow-xs">
        <div className="flex items-center gap-2 mb-2">
          <ShieldAlert className="w-5 h-5 text-rose-600 shrink-0" />
          <h2 className="text-base font-black uppercase tracking-wider text-rose-700">
            Zone dangereuse
          </h2>
        </div>

        <p className="text-xs sm:text-sm text-rose-900/80 font-medium mb-4">
          La suppression définitive efface ton compte, tes données et tes fichiers pour toujours.
        </p>

        <button
          type="button"
          onClick={openDeleteModal}
          className="w-full min-h-[52px] px-4 py-3 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-black text-sm sm:text-base flex items-center justify-center gap-2 shadow-sm active:scale-[0.98] transition-all cursor-pointer"
        >
          <Trash2 className="w-5 h-5" />
          <span>Supprimer mon compte définitivement</span>
        </button>
      </section>

      {/* Modal confirmation 2 étapes */}
      {deleteStep > 0 && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-md rounded-3xl p-5 sm:p-6 shadow-2xl border-2 border-rose-500 relative animate-in fade-in zoom-in-95 duration-150">
            <button
              type="button"
              onClick={closeDeleteModal}
              disabled={isDeleting}
              className="absolute top-4 right-4 w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-700 cursor-pointer"
              aria-label="Fermer"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-3 mb-4">
              <div className="w-12 h-12 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div>
                <span className="text-[10px] font-black uppercase tracking-wider text-rose-600">
                  {deleteStep === 1 ? 'Étape 1 sur 2' : 'Étape 2 sur 2 · Confirmation finale'}
                </span>
                <h3 className="text-lg font-black text-slate-900">
                  Suppression définitive
                </h3>
              </div>
            </div>

            {deleteStep === 1 ? (
              <>
                <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-sm text-rose-950 font-semibold leading-relaxed whitespace-pre-line mb-5">
                  {"T'es sur le point de supprimer ton compte EFA EDO définitivement.\nTon profil, tes photos, tes réalisations, tes réservations et tout ton historique seront effacés pour toujours. Tu ne pourras plus te connecter avec ce compte. Cette action est irréversible, on ne pourra pas récupérer ton compte."}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={closeDeleteModal}
                    className="w-full py-3.5 px-4 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-extrabold text-sm cursor-pointer"
                  >
                    Annuler
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      sounds.playClick();
                      setDeleteStep(2);
                    }}
                    className="w-full py-3.5 px-4 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-black text-sm shadow-sm cursor-pointer"
                  >
                    Oui, je veux supprimer
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="text-sm font-semibold text-slate-700 mb-3">
                  Pour confirmer la suppression définitive de ton compte, tape{' '}
                  <span className="font-black text-rose-600">SUPPRIMER</span> ci-dessous :
                </p>

                <input
                  type="text"
                  value={confirmInput}
                  onChange={(e) => setConfirmInput(e.target.value)}
                  placeholder="SUPPRIMER"
                  autoCapitalize="characters"
                  autoComplete="off"
                  autoFocus
                  disabled={isDeleting}
                  className="w-full px-4 py-3.5 rounded-2xl border-2 border-slate-300 focus:border-rose-500 text-center font-black text-base tracking-wider text-slate-900 outline-none mb-3"
                />

                {deleteError && (
                  <div className="mb-3 p-3 rounded-xl bg-rose-50 border border-rose-300 text-rose-800 text-xs font-bold">
                    {deleteError}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={closeDeleteModal}
                    disabled={isDeleting}
                    className="w-full py-3.5 px-4 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-extrabold text-sm cursor-pointer"
                  >
                    Annuler
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmDeleteAccount}
                    disabled={confirmInput.trim() !== 'SUPPRIMER' || isDeleting}
                    className="w-full py-3.5 px-4 rounded-2xl bg-rose-600 hover:bg-rose-700 disabled:bg-slate-200 disabled:text-slate-400 text-white font-black text-sm shadow-sm active:scale-[0.98] transition-all cursor-pointer"
                  >
                    {isDeleting ? 'Suppression...' : 'Supprimer définitivement'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
