import { createClient } from 'npm:@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function normalizePhoneDigits(phone?: string | null): string {
  if (!phone || typeof phone !== 'string') return '';
  return phone.replace(/\D/g, '');
}

function phonesMatch(phoneA?: string | null, phoneB?: string | null): boolean {
  const a = normalizePhoneDigits(phoneA);
  const b = normalizePhoneDigits(phoneB);
  if (!a || !b || a.length < 6 || b.length < 6) return false;
  if (a === b) return true;
  const suffixA = a.length >= 8 ? a.slice(-8) : a;
  const suffixB = b.length >= 8 ? b.slice(-8) : b;
  return (
    a.endsWith(suffixB) ||
    b.endsWith(suffixA) ||
    a.includes(b) ||
    b.includes(a)
  );
}

function isMissingRelationOrColumnError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  const code = err.code || '';
  const msg = (err.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === '42703' ||
    code === 'PGRST204' ||
    code === 'PGRST205' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the table') ||
    msg.includes('schema cache')
  );
}

// Supprime en toute sécurité dans une table (ignore proprement les tables optionnelles non créées)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function safeDeleteEq(supabaseAdmin: any, table: string, column: string, value: string) {
  if (!value) return;
  try {
    const { error } = await supabaseAdmin.from(table).delete().eq(column, value);
    if (error && !isMissingRelationOrColumnError(error)) {
      console.warn(`Suppression ${table}.${column} avertissement:`, error.message);
    }
  } catch (err) {
    console.warn(`Suppression ${table}.${column} exception:`, err);
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function safeDeleteIn(supabaseAdmin: any, table: string, column: string, values: string[]) {
  const unique = Array.from(new Set(values.filter(Boolean)));
  if (unique.length === 0) return;
  try {
    const { error } = await supabaseAdmin.from(table).delete().in(column, unique);
    if (error && !isMissingRelationOrColumnError(error)) {
      console.warn(`Suppression ${table}.${column} IN avertissement:`, error.message);
    }
  } catch (err) {
    console.warn(`Suppression ${table}.${column} IN exception:`, err);
  }
}

function extractPortfolioPathFromUrl(url?: string | null): string | null {
  if (!url || typeof url !== 'string') return null;
  const markers = [
    '/storage/v1/object/public/portfolios/',
    '/storage/v1/render/image/public/portfolios/',
  ];
  for (const marker of markers) {
    const idx = url.indexOf(marker);
    if (idx !== -1) {
      return decodeURIComponent(url.slice(idx + marker.length).split('?')[0]);
    }
  }
  return null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function deleteBucketFolderContents(supabaseAdmin: any, bucket: string, prefix: string) {
  try {
    const cleanPrefix = prefix.replace(/^\/+|\/+$/g, '');
    if (!cleanPrefix) return;

    const { data: items, error } = await supabaseAdmin.storage
      .from(bucket)
      .list(cleanPrefix, { limit: 200 });

    if (error || !Array.isArray(items) || items.length === 0) return;

    const filePaths: string[] = [];
    for (const item of items) {
      if (!item?.name) continue;
      const fullPath = `${cleanPrefix}/${item.name}`;
      if (item.id === null) {
        // Sous-dossier éventuel
        await deleteBucketFolderContents(supabaseAdmin, bucket, fullPath);
      } else {
        filePaths.push(fullPath);
      }
    }

    if (filePaths.length > 0) {
      await supabaseAdmin.storage.from(bucket).remove(filePaths);
    }
  } catch (err) {
    console.warn(`Nettoyage Storage ${bucket}/${prefix} exception:`, err);
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Méthode non autorisée.' }, 405);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const supabaseServiceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

  if (!supabaseUrl || !supabaseServiceRoleKey) {
    return jsonResponse({ error: 'Configuration serveur Supabase manquante.' }, 500);
  }

  let body: {
    confirmation?: unknown;
    accountId?: unknown;
    artisanId?: unknown;
    phone?: unknown;
  };

  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: 'Corps de requête JSON invalide.' }, 400);
  }

  if (body?.confirmation !== 'SUPPRIMER') {
    return jsonResponse(
      { error: 'Vous devez saisir SUPPRIMER pour confirmer cette action.' },
      400
    );
  }

  const requestedAccountId = typeof body.accountId === 'string' ? body.accountId.trim() : '';
  const requestedArtisanId = typeof body.artisanId === 'string' ? body.artisanId.trim() : '';
  const requestedPhone = typeof body.phone === 'string' ? body.phone.trim() : '';

  const supabaseAdmin = createClient(supabaseUrl, supabaseServiceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // 1. Vérification d'identité stricte : l'utilisateur ne peut supprimer QUE son propre compte
  let verifiedAuthUserId: string | null = null;
  let verifiedPhone: string = '';
  let verifiedEmail: string = '';

  const authHeader = req.headers.get('Authorization') || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  if (bearerToken && bearerToken !== supabaseAnonKey && supabaseAnonKey) {
    const supabaseAuthClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: `Bearer ${bearerToken}` } },
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: userData, error: userErr } = await supabaseAuthClient.auth.getUser();
    if (!userErr && userData?.user) {
      verifiedAuthUserId = userData.user.id;
      verifiedPhone = userData.user.phone || '';
      verifiedEmail = userData.user.email || '';
    }
  }

  const verifiedArtisanIds: string[] = [];
  const verifiedClientIds: string[] = [];
  const verifiedPhonesToClean: string[] = [];
  const explicitPortfolioPaths: string[] = [];

  if (verifiedPhone) verifiedPhonesToClean.push(verifiedPhone);

  // 2. Identifier UNIQUEMENT les enregistrements appartenant à l'utilisateur vérifié
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: allArtisans } = await supabaseAdmin.from('artisans').select('*');
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: allClients } = await supabaseAdmin.from('clients').select('*');

  if (verifiedAuthUserId) {
    // Cas A : utilisateur authentifié via Supabase Auth JWT
    if (Array.isArray(allArtisans)) {
      for (const art of allArtisans) {
        const matchesAuthUid =
          String(art.user_id || '') === verifiedAuthUserId ||
          String(art.id || '') === verifiedAuthUserId;
        const matchesPhone =
          verifiedPhone &&
          (phonesMatch(art.phone, verifiedPhone) || phonesMatch(art.whatsapp, verifiedPhone));
        const matchesEmail =
          verifiedEmail &&
          typeof art.email === 'string' &&
          art.email.toLowerCase().trim() === verifiedEmail.toLowerCase().trim();

        if (matchesAuthUid || matchesPhone || matchesEmail) {
          verifiedArtisanIds.push(String(art.id));
          if (art.phone) verifiedPhonesToClean.push(String(art.phone));
          if (art.whatsapp) verifiedPhonesToClean.push(String(art.whatsapp));
          const pAvatar = extractPortfolioPathFromUrl(art.avatar);
          const pCover = extractPortfolioPathFromUrl(art.cover_image);
          if (pAvatar) explicitPortfolioPaths.push(pAvatar);
          if (pCover) explicitPortfolioPaths.push(pCover);
          if (Array.isArray(art.work_photos)) {
            for (const wp of art.work_photos) {
              const pWork = extractPortfolioPathFromUrl(wp);
              if (pWork) explicitPortfolioPaths.push(pWork);
            }
          }
        }
      }
    }

    if (Array.isArray(allClients)) {
      for (const cl of allClients) {
        const matchesAuthUid =
          String(cl.user_id || '') === verifiedAuthUserId ||
          String(cl.id || '') === verifiedAuthUserId;
        const matchesPhone = verifiedPhone && phonesMatch(cl.phone, verifiedPhone);
        if (matchesAuthUid || matchesPhone) {
          verifiedClientIds.push(String(cl.id));
          if (cl.phone) verifiedPhonesToClean.push(String(cl.phone));
        }
      }
    }
  } else {
    // Cas B : session EFA EDO par numéro WhatsApp + ID exact vérifiés côté serveur
    if (!requestedPhone || normalizePhoneDigits(requestedPhone).length < 6 || (!requestedAccountId && !requestedArtisanId)) {
      return jsonResponse(
        { error: 'Authentification requise pour supprimer ce compte.' },
        401
      );
    }

    let ownershipConfirmed = false;

    if (Array.isArray(allArtisans)) {
      for (const art of allArtisans) {
        const artId = String(art.id);
        const idMatches =
          (requestedArtisanId && artId === requestedArtisanId) ||
          (requestedAccountId && artId === requestedAccountId);
        const phoneMatches =
          phonesMatch(art.phone, requestedPhone) || phonesMatch(art.whatsapp, requestedPhone);

        if (idMatches && phoneMatches) {
          ownershipConfirmed = true;
          verifiedArtisanIds.push(artId);
          if (art.phone) verifiedPhonesToClean.push(String(art.phone));
          if (art.whatsapp) verifiedPhonesToClean.push(String(art.whatsapp));
          if (art.user_id && !verifiedAuthUserId) {
            verifiedAuthUserId = String(art.user_id);
          }
          const pAvatar = extractPortfolioPathFromUrl(art.avatar);
          const pCover = extractPortfolioPathFromUrl(art.cover_image);
          if (pAvatar) explicitPortfolioPaths.push(pAvatar);
          if (pCover) explicitPortfolioPaths.push(pCover);
          if (Array.isArray(art.work_photos)) {
            for (const wp of art.work_photos) {
              const pWork = extractPortfolioPathFromUrl(wp);
              if (pWork) explicitPortfolioPaths.push(pWork);
            }
          }
        }
      }
    }

    if (Array.isArray(allClients)) {
      for (const cl of allClients) {
        const clId = String(cl.id);
        const idMatches = requestedAccountId && clId === requestedAccountId;
        const phoneMatches = phonesMatch(cl.phone, requestedPhone);

        if (idMatches && phoneMatches) {
          ownershipConfirmed = true;
          verifiedClientIds.push(clId);
          if (cl.phone) verifiedPhonesToClean.push(String(cl.phone));
          if (cl.user_id && !verifiedAuthUserId) {
            verifiedAuthUserId = String(cl.user_id);
          }
        } else if (ownershipConfirmed && phoneMatches) {
          // Même numéro vérifié possédant un profil client associé
          verifiedClientIds.push(clId);
        }
      }
    }

    // Si propriétaire vérifié en tant que client, inclure aussi l'éventuel profil artisan du même numéro vérifié
    if (ownershipConfirmed && Array.isArray(allArtisans)) {
      for (const art of allArtisans) {
        const artId = String(art.id);
        if (
          !verifiedArtisanIds.includes(artId) &&
          (phonesMatch(art.phone, requestedPhone) || phonesMatch(art.whatsapp, requestedPhone))
        ) {
          verifiedArtisanIds.push(artId);
          const pAvatar = extractPortfolioPathFromUrl(art.avatar);
          const pCover = extractPortfolioPathFromUrl(art.cover_image);
          if (pAvatar) explicitPortfolioPaths.push(pAvatar);
          if (pCover) explicitPortfolioPaths.push(pCover);
          if (Array.isArray(art.work_photos)) {
            for (const wp of art.work_photos) {
              const pWork = extractPortfolioPathFromUrl(wp);
              if (pWork) explicitPortfolioPaths.push(pWork);
            }
          }
        }
      }
    }

    if (!ownershipConfirmed) {
      return jsonResponse(
        { error: 'Accès refusé : les identifiants ne correspondent pas à votre compte.' },
        403
      );
    }

    verifiedPhonesToClean.push(requestedPhone);
  }

  const allOwnerIds = Array.from(
    new Set([
      ...(verifiedAuthUserId ? [verifiedAuthUserId] : []),
      ...verifiedArtisanIds,
      ...verifiedClientIds,
    ])
  );

  // 3. Supprimer les fichiers Storage du bucket 'portfolios' (dossier artisan_<ID>/ et chemins extraits)
  for (const artId of verifiedArtisanIds) {
    const cleanId = artId.replace(/[^a-zA-Z0-9_-]/g, '_');
    const prefixed = cleanId.startsWith('artisan_') ? cleanId : `artisan_${cleanId}`;
    await deleteBucketFolderContents(supabaseAdmin, 'portfolios', prefixed);
    if (prefixed !== cleanId) {
      await deleteBucketFolderContents(supabaseAdmin, 'portfolios', cleanId);
    }
  }

  // Si les dossiers contenaient l'ID temporaire art-..., extraire aussi les dossiers parents des URLs stockées
  const folderPrefixesFromUrls = new Set<string>();
  for (const p of explicitPortfolioPaths) {
    const slashIdx = p.indexOf('/');
    if (slashIdx > 0) {
      folderPrefixesFromUrls.add(p.slice(0, slashIdx));
    }
  }
  for (const folder of folderPrefixesFromUrls) {
    await deleteBucketFolderContents(supabaseAdmin, 'portfolios', folder);
  }
  if (explicitPortfolioPaths.length > 0) {
    try {
      await supabaseAdmin.storage.from('portfolios').remove(explicitPortfolioPaths);
    } catch {
      // already removed
    }
  }

  // 4. Supprimer avis, réservations, favoris, messages, boost_requests liés à l'utilisateur
  if (verifiedArtisanIds.length > 0) {
    await safeDeleteIn(supabaseAdmin, 'reviews', 'artisan_id', verifiedArtisanIds);
    await safeDeleteIn(supabaseAdmin, 'boost_requests', 'artisan_id', verifiedArtisanIds);
    await safeDeleteIn(supabaseAdmin, 'reservations', 'artisan_id', verifiedArtisanIds);
    await safeDeleteIn(supabaseAdmin, 'favorites', 'artisan_id', verifiedArtisanIds);
    await safeDeleteIn(supabaseAdmin, 'favoris', 'artisan_id', verifiedArtisanIds);
    await safeDeleteIn(supabaseAdmin, 'messages', 'artisan_id', verifiedArtisanIds);
  }

  if (allOwnerIds.length > 0) {
    await safeDeleteIn(supabaseAdmin, 'reviews', 'client_id', allOwnerIds);
    await safeDeleteIn(supabaseAdmin, 'reservations', 'client_id', allOwnerIds);
    await safeDeleteIn(supabaseAdmin, 'reservations', 'user_id', allOwnerIds);
    await safeDeleteIn(supabaseAdmin, 'favorites', 'client_id', allOwnerIds);
    await safeDeleteIn(supabaseAdmin, 'favorites', 'user_id', allOwnerIds);
    await safeDeleteIn(supabaseAdmin, 'favoris', 'client_id', allOwnerIds);
    await safeDeleteIn(supabaseAdmin, 'favoris', 'user_id', allOwnerIds);
    await safeDeleteIn(supabaseAdmin, 'messages', 'sender_id', allOwnerIds);
    await safeDeleteIn(supabaseAdmin, 'messages', 'receiver_id', allOwnerIds);
    await safeDeleteIn(supabaseAdmin, 'messages', 'client_id', allOwnerIds);
    await safeDeleteIn(supabaseAdmin, 'messages', 'user_id', allOwnerIds);
    await safeDeleteIn(supabaseAdmin, 'profiles', 'id', allOwnerIds);
  }

  // Supprimer également les avis / réservations liés par téléphone vérifié
  const uniquePhones = Array.from(new Set(verifiedPhonesToClean.filter(Boolean)));
  if (uniquePhones.length > 0) {
    await safeDeleteIn(supabaseAdmin, 'reviews', 'client_phone', uniquePhones);
    await safeDeleteIn(supabaseAdmin, 'reservations', 'client_phone', uniquePhones);
  }

  // 5. Supprimer les fiches artisans & clients
  if (verifiedArtisanIds.length > 0) {
    await safeDeleteIn(supabaseAdmin, 'artisans', 'id', verifiedArtisanIds);
  }
  if (verifiedClientIds.length > 0) {
    await safeDeleteIn(supabaseAdmin, 'clients', 'id', verifiedClientIds);
  }
  if (verifiedAuthUserId) {
    await safeDeleteEq(supabaseAdmin, 'profiles', 'user_id', verifiedAuthUserId);
  }

  // 6. Supprimer l'utilisateur dans auth.users via service_role si présent
  if (verifiedAuthUserId) {
    try {
      const { error: authDelError } = await supabaseAdmin.auth.admin.deleteUser(verifiedAuthUserId);
      if (authDelError) {
        console.warn('Suppression auth.users avertissement:', authDelError.message);
      }
    } catch (err) {
      console.warn('Suppression auth.users exception:', err);
    }
  }

  return jsonResponse({
    success: true,
    message: 'Ton compte a été supprimé définitivement.',
  });
});
