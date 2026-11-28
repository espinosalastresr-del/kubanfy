"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type Tab = "inicio" | "buscar" | "biblioteca" | "perfil";
type AuthStatus = "loading" | "authenticated" | "guest" | "unavailable";
type Track = {
  id: string;
  trackId: string | null;
  provider?: string;
  providerTrackId?: string;
  title: string;
  artist: string;
  artwork: string | null;
  durationSeconds: number | null;
  country: string;
  rank?: number;
  tone: string;
};
type Artist = { id: string; name: string; slug: string; verified: boolean };
type RankedTrack = { rank: number; track_id: string; title: string; score?: number; metrics?: Record<string, unknown> };
type ReleaseTrack = { id: string; title: string; duration: number | null };
type HomeResponse = {
  country: string;
  local_artists: Artist[];
  top_50_country: RankedTrack[];
  top_50_global: RankedTrack[];
  new_releases: ReleaseTrack[];
  trending?: RankedTrack[];
  viral_by_country?: RankedTrack[];
};
type SearchResult = {
  provider: string;
  provider_track_id: string;
  title: string;
  artists: string[];
  album: string | null;
  duration: number | null;
  artwork: string | null;
  isrc: string | null;
};
type AuthResponse = {
  user: {
    id: string;
    full_name: string;
    age: number;
    email: string;
    country_of_origin: string;
    preferred_content_country: string | null;
    content_country_mode: string;
    created_at: string;
    roles: string[];
    permissions: string[];
  };
  session: {
    id: string;
    expires_at: string;
    detected_country: string | null;
    content_country: string | null;
  };
};
type ManagedDevice = {
  id: string;
  name: string;
  created_at: string;
  last_seen_at: string;
  last_ip: string | null;
  last_country: string | null;
  user_agent: string | null;
  is_current: boolean;
  active_sessions: number;
};
type ManagedSession = {
  id: string;
  device_id: string | null;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
  last_ip: string | null;
  last_country: string | null;
  user_agent: string | null;
  is_current: boolean;
};
type PreviewResponse = {
  available: boolean;
  url?: string | null;
  expires_in_seconds?: number | null;
  duration_seconds?: number | null;
  codec?: string | null;
};
type StoredPreferences = { country?: string; favorites?: Track[]; recent?: Track[] };

const AUTH_API = (process.env.NEXT_PUBLIC_AUTH_API_URL || "https://kubanfy-auth-v2.globumlatinmusic.workers.dev").replace(/\/+$/, "");
const AUTH_WEB = (process.env.NEXT_PUBLIC_AUTH_WEB_URL || "https://kubanfy-auth-web.globumlatinmusic.workers.dev").replace(/\/+$/, "");
const STORAGE_KEY = "kubanfy-dashboard-v2";
const COUNTRY_NAMES: Record<string, string> = {
  CU: "Cuba",
  US: "Estados Unidos",
  ES: "España",
  PR: "Puerto Rico",
  MX: "México",
};
const TONES = ["coral", "gold", "violet", "blue", "green", "pink", "orange", "teal"];

const nav = [
  { id: "inicio" as Tab, label: "Inicio", glyph: "⌂" },
  { id: "buscar" as Tab, label: "Buscar", glyph: "⌕" },
  { id: "biblioteca" as Tab, label: "Tu biblioteca", glyph: "▤" },
  { id: "perfil" as Tab, label: "Perfil", glyph: "◉" },
];

function isCountry(value: unknown): value is string {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(COUNTRY_NAMES, value);
}

function isTrack(value: unknown): value is Track {
  if (!value || typeof value !== "object") return false;
  const track = value as Partial<Track>;
  return typeof track.id === "string" && typeof track.title === "string" &&
    typeof track.artist === "string" && typeof track.country === "string" &&
    (typeof track.trackId === "string" || track.trackId === null);
}

function durationLabel(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return "—";
  const minutes = Math.floor(seconds / 60);
  const remainder = Math.floor(seconds % 60).toString().padStart(2, "0");
  return minutes + ":" + remainder;
}

function trackTone(id: string): string {
  let hash = 0;
  for (let index = 0; index < id.length; index += 1) hash = (hash * 31 + id.charCodeAt(index)) | 0;
  return TONES[Math.abs(hash) % TONES.length];
}

function mapHomeTracks(home: HomeResponse, country: string): Track[] {
  const mapped = new Map<string, Track>();
  for (const item of home.top_50_country || []) {
    if (!item.track_id || !item.title) continue;
    mapped.set(item.track_id, {
      id: item.track_id,
      trackId: item.track_id,
      title: item.title,
      artist: "Artista sin ficha",
      artwork: null,
      durationSeconds: null,
      country,
      rank: item.rank,
      tone: trackTone(item.track_id),
    });
  }
  for (const item of home.new_releases || []) {
    if (!item.id || !item.title) continue;
    const existing = mapped.get(item.id);
    mapped.set(item.id, {
      id: item.id,
      trackId: item.id,
      title: item.title,
      artist: existing?.artist || "Artista sin ficha",
      artwork: existing?.artwork || null,
      durationSeconds: item.duration ?? existing?.durationSeconds ?? null,
      country,
      rank: existing?.rank,
      tone: existing?.tone || trackTone(item.id),
    });
  }
  return Array.from(mapped.values()).sort((a, b) => (a.rank ?? 999) - (b.rank ?? 999));
}

function mapSearchTrack(item: SearchResult, country: string): Track {
  const id = item.provider + ":" + item.provider_track_id;
  return {
    id,
    trackId: null,
    provider: item.provider,
    providerTrackId: item.provider_track_id,
    title: item.title,
    artist: item.artists?.join(", ") || "Artista sin ficha",
    artwork: item.artwork ?? null,
    durationSeconds: item.duration ?? null,
    country,
    tone: trackTone(id),
  };
}

function Cover({ track, size = "medium" }: { track: Track; size?: "small" | "medium" | "large" }) {
  return (
    <div className={"cover cover-" + size + " tone-" + track.tone} role="img" aria-label={"Portada de " + track.title}>
      {track.artwork && <img src={track.artwork} alt="" loading="lazy" decoding="async" />}
      {!track.artwork && <span className="cover-symbol">KF</span>}
    </div>
  );
}

function Icon({ name }: { name: string }) {
  const paths: Record<string, string> = {
    search: "M21 21l-4.3-4.3M10.8 18a7.2 7.2 0 1 1 0-14.4 7.2 7.2 0 0 1 0 14.4Z",
    play: "m8 5 12 7-12 7V5Z",
    pause: "M8 5h3v14H8zM15 5h3v14h-3z",
    heart: "M20.8 8.8c0 5.2-8.8 10-8.8 10S3.2 14 3.2 8.8A4.7 4.7 0 0 1 12 6.1a4.7 4.7 0 0 1 8.8 2.7Z",
    next: "m5 5 10 7-10 7V5Zm13 0v14",
    previous: "m19 5-10 7 10 7V5ZM6 5v14",
    arrow: "M5 12h14m-6-6 6 6-6 6",
    refresh: "M20 7v5h-5M4 17v-5h5m-4.1-3A7 7 0 0 1 17 6l3 6M4 12l3 6a7 7 0 0 0 12.1-3",
  };
  return <svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d={paths[name] || paths.arrow} /></svg>;
}

function TrackCard({ track, favorite, onFavorite, onPlay }: {
  track: Track;
  favorite: boolean;
  onFavorite: () => void;
  onPlay: () => void;
}) {
  return (
    <article className="track-card">
      <button className="cover-button" onClick={onPlay} disabled={!track.provider || !track.providerTrackId} aria-label={"Vista previa de " + track.title}>
        <Cover track={track} />
        <span className="cover-play"><Icon name="play" /></span>
      </button>
      <div className="track-card-meta">
        <div><strong>{track.title}</strong><span>{track.artist}</span></div>
        <button className={favorite ? "favorite-button loved" : "favorite-button"} aria-label={favorite ? "Quitar de guardados locales" : "Guardar en este dispositivo"} onClick={onFavorite}>
          <Icon name="heart" />
        </button>
      </div>
    </article>
  );
}

function TrackRow({ track, index, favorite, onFavorite, onPlay }: {
  track: Track;
  index: number;
  favorite: boolean;
  onFavorite: () => void;
  onPlay: () => void;
}) {
  return (
    <div className="track-row">
      <button className="track-index" onClick={onPlay} disabled={!track.provider || !track.providerTrackId} aria-label={"Vista previa de " + track.title}>{String(index).padStart(2, "0")}</button>
      <Cover track={track} size="small" />
      <button className="track-row-info" onClick={onPlay}><strong>{track.title}</strong><small>{track.artist}</small></button>
      <span className="track-country">{track.country}</span>
      <button className={favorite ? "favorite-button loved" : "favorite-button"} aria-label={favorite ? "Quitar de guardados locales" : "Guardar en este dispositivo"} onClick={onFavorite}><Icon name="heart" /></button>
      <span className="track-time">{durationLabel(track.durationSeconds)}</span>
    </div>
  );
}

export default function Dashboard() {
  const [tab, setTab] = useState<Tab>("inicio");
  const [query, setQuery] = useState("");
  const [country, setCountry] = useState("CU");
  const [preferencesReady, setPreferencesReady] = useState(false);
  const [favorites, setFavorites] = useState<Track[]>([]);
  const [recent, setRecent] = useState<Track[]>([]);
  const [home, setHome] = useState<HomeResponse | null>(null);
  const [homeState, setHomeState] = useState<"loading" | "ready" | "error">("loading");
  const [homeError, setHomeError] = useState("");
  const [homeReloadKey, setHomeReloadKey] = useState(0);
  const [searchResults, setSearchResults] = useState<Track[]>([]);
  const [searchState, setSearchState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [searchError, setSearchError] = useState("");
  const [authStatus, setAuthStatus] = useState<AuthStatus>("loading");
  const [session, setSession] = useState<AuthResponse | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [devices, setDevices] = useState<ManagedDevice[]>([]);
  const [managedSessions, setManagedSessions] = useState<ManagedSession[]>([]);
  const [securityState, setSecurityState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [securityError, setSecurityError] = useState("");
  const [securityBusyId, setSecurityBusyId] = useState<string | null>(null);
  const [current, setCurrent] = useState<Track | null>(null);
  const [playing, setPlaying] = useState(false);
  const [playbackBusy, setPlaybackBusy] = useState(false);
  const [playbackError, setPlaybackError] = useState("");
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const audioRef = useRef<HTMLAudioElement>(null);
  const localCountryPreference = useRef(false);

  const loadSession = useCallback(async () => {
    setAuthStatus("loading");
    try {
      const response = await fetch(AUTH_API + "/api/v1/auth/me", {
        method: "GET",
        credentials: "include",
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      if (response.status === 401) {
        setSession(null);
        setAuthStatus("guest");
        return;
      }
      if (!response.ok) throw new Error("No se pudo comprobar la sesión.");
      const data = await response.json() as AuthResponse;
      if (!data.user || !data.session) throw new Error("Respuesta de sesión incompleta.");
      setSession(data);
      setAuthStatus("authenticated");
      if (!localCountryPreference.current && isCountry(data.session.content_country)) {
        setCountry(data.session.content_country);
      }
    } catch {
      setSession(null);
      setAuthStatus("unavailable");
    }
  }, []);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const stored = JSON.parse(raw) as StoredPreferences;
        if (isCountry(stored.country)) {
          setCountry(stored.country);
          localCountryPreference.current = true;
        }
        if (Array.isArray(stored.favorites)) setFavorites(stored.favorites.filter(isTrack).slice(0, 100));
        if (Array.isArray(stored.recent)) setRecent(stored.recent.filter(isTrack).slice(0, 20));
      }
    } catch {
      // Private browsing or corrupt local state must not block the Dashboard.
    } finally {
      setPreferencesReady(true);
    }
  }, []);

  useEffect(() => {
    if (!preferencesReady) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ country, favorites, recent }));
    } catch {
      // The Dashboard remains usable when browser storage is unavailable.
    }
  }, [country, favorites, recent, preferencesReady]);

  useEffect(() => {
    void loadSession();
    const refreshSession = () => { void loadSession(); };
    window.addEventListener("focus", refreshSession);
    return () => window.removeEventListener("focus", refreshSession);
  }, [loadSession]);

  useEffect(() => {
    const controller = new AbortController();
    setHomeState("loading");
    setHomeError("");
    fetch("/api/catalog/home?country=" + encodeURIComponent(country), { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const body = await response.json().catch(() => null);
        if (!response.ok || !body) throw new Error(body?.error || "El catálogo no está disponible.");
        return body as HomeResponse;
      })
      .then((data) => {
        setHome(data);
        setHomeState("ready");
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setHomeError(error instanceof Error ? error.message : "No se pudo cargar el catálogo.");
        setHomeState("error");
      });
    return () => controller.abort();
  }, [country, homeReloadKey]);

  useEffect(() => {
    const value = query.trim();
    if (!value) {
      setSearchResults([]);
      setSearchState("idle");
      setSearchError("");
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setSearchState("loading");
      setSearchError("");
      fetch("/api/catalog/search?q=" + encodeURIComponent(value), { cache: "no-store", signal: controller.signal })
        .then(async (response) => {
          const body = await response.json().catch(() => null);
          if (!response.ok || !Array.isArray(body)) throw new Error(body?.error || "La búsqueda no está disponible.");
          return body as SearchResult[];
        })
        .then((items) => {
          setSearchResults(items.map((item) => mapSearchTrack(item, country)));
          setSearchState("ready");
        })
        .catch((error: unknown) => {
          if (error instanceof DOMException && error.name === "AbortError") return;
          setSearchError(error instanceof Error ? error.message : "No se pudo completar la búsqueda.");
          setSearchState("error");
        });
    }, 350);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, country]);

  const homeTracks = useMemo(() => home ? mapHomeTracks(home, country) : [], [home, country]);
  const countryName = COUNTRY_NAMES[country] || "Cuba";

  const toggleFavorite = (track: Track) => {
    setFavorites((old) => old.some((item) => item.id === track.id)
      ? old.filter((item) => item.id !== track.id)
      : [track, ...old].slice(0, 100));
  };

  async function playTrack(track: Track) {
    setPlaybackError("");
    setCurrent(track);
    if (!(track.provider && track.providerTrackId)) {
      setPlaybackError("Esta canción no ofrece una vista previa oficial. La reproducción completa requiere una sesión autorizada.");
      return;
    }
    setPlaybackBusy(true);
    try {
      const response = await fetch("/api/catalog/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ provider: track.provider, provider_track_id: track.providerTrackId }),
        cache: "no-store",
      });
      const preview = await response.json().catch(() => null) as PreviewResponse | { error?: string } | null;
      if (!response.ok || !preview || !("available" in preview) || !preview.available || !preview.url) {
        const message = preview && "error" in preview && preview.error ? preview.error : "La reproducción no está disponible para esta canción.";
        throw new Error(message);
      }
      const signedUrl = new URL(preview.url);
      if (signedUrl.protocol !== "https:") throw new Error("El servicio devolvió una dirección de audio no segura.");
      const audio = audioRef.current;
      if (!audio) throw new Error("El reproductor no está disponible.");
      audio.src = signedUrl.toString();
      audio.load();
      await audio.play();
      setRecent((old) => [track, ...old.filter((item) => item.id !== track.id)].slice(0, 20));
    } catch (error) {
      setPlaying(false);
      setPlaybackError(error instanceof Error ? error.message : "No se pudo iniciar la reproducción.");
    } finally {
      setPlaybackBusy(false);
    }
  }

  async function togglePlayback() {
    const audio = audioRef.current;
    if (!audio || !audio.src) {
      if (current) await playTrack(current);
      else setPlaybackError("Selecciona una canción del catálogo para comenzar.");
      return;
    }
    try {
      if (audio.paused) await audio.play();
      else audio.pause();
    } catch {
      setPlaybackError("Safari no pudo iniciar el audio. Toca reproducir de nuevo.");
    }
  }

  const loadSecurity = useCallback(async () => {
    setSecurityState("loading");
    setSecurityError("");
    try {
      const [deviceResponse, sessionResponse] = await Promise.all([
        fetch(AUTH_API + "/api/v1/auth/devices", {
          credentials: "include", cache: "no-store", headers: { Accept: "application/json" },
        }),
        fetch(AUTH_API + "/api/v1/auth/sessions", {
          credentials: "include", cache: "no-store", headers: { Accept: "application/json" },
        }),
      ]);
      if (deviceResponse.status === 401 || sessionResponse.status === 401) {
        setSession(null);
        setAuthStatus("guest");
        setDevices([]);
        setManagedSessions([]);
        throw new Error("La sesión expiró. Inicia sesión nuevamente.");
      }
      if (!deviceResponse.ok || !sessionResponse.ok) {
        throw new Error("No se pudo consultar la seguridad de la cuenta.");
      }
      const [deviceData, sessionData] = await Promise.all([
        deviceResponse.json() as Promise<ManagedDevice[]>,
        sessionResponse.json() as Promise<ManagedSession[]>,
      ]);
      if (!Array.isArray(deviceData) || !Array.isArray(sessionData)) {
        throw new Error("El servicio devolvió un inventario de seguridad inválido.");
      }
      setDevices(deviceData);
      setManagedSessions(sessionData);
      setSecurityState("ready");
    } catch (error) {
      setSecurityError(error instanceof Error ? error.message : "Error al consultar dispositivos y sesiones.");
      setSecurityState("error");
    }
  }, []);

  useEffect(() => {
    if (tab === "perfil" && authStatus === "authenticated") void loadSecurity();
  }, [tab, authStatus, loadSecurity]);

  async function revokeManagedDevice(device: ManagedDevice) {
    if (!window.confirm("¿Revocar este dispositivo y todas sus sesiones?")) return;
    setSecurityBusyId(device.id);
    setSecurityError("");
    try {
      const response = await fetch(AUTH_API + "/api/v1/auth/devices/" + encodeURIComponent(device.id), {
        method: "DELETE", credentials: "include", cache: "no-store",
      });
      if (response.status !== 204) throw new Error(response.status === 404 ? "El dispositivo ya no existe." : "No se pudo revocar el dispositivo.");
      if (device.is_current) {
        setSession(null);
        setAuthStatus("guest");
        setDevices([]);
        setManagedSessions([]);
        window.location.href = AUTH_WEB + "/login";
        return;
      }
      await loadSecurity();
    } catch (error) {
      setSecurityError(error instanceof Error ? error.message : "No se pudo revocar el dispositivo.");
    } finally {
      setSecurityBusyId(null);
    }
  }

  async function revokeManagedSession(session: ManagedSession) {
    if (!window.confirm("¿Cerrar esta sesión de forma remota?")) return;
    setSecurityBusyId(session.id);
    setSecurityError("");
    try {
      const response = await fetch(AUTH_API + "/api/v1/auth/sessions/" + encodeURIComponent(session.id), {
        method: "DELETE", credentials: "include", cache: "no-store",
      });
      if (response.status !== 204) throw new Error(response.status === 404 ? "La sesión ya no existe." : "No se pudo cerrar la sesión.");
      if (session.is_current) {
        setSession(null);
        setAuthStatus("guest");
        setDevices([]);
        setManagedSessions([]);
        window.location.href = AUTH_WEB + "/login";
        return;
      }
      await loadSecurity();
    } catch (error) {
      setSecurityError(error instanceof Error ? error.message : "No se pudo cerrar la sesión.");
    } finally {
      setSecurityBusyId(null);
    }
  }

  async function logout() {
    try {
      const response = await fetch(AUTH_API + "/api/v1/auth/logout", {
        method: "POST",
        credentials: "include",
        cache: "no-store",
      });
      if (!response.ok && response.status !== 204) throw new Error("No se pudo cerrar la sesión.");
      setSession(null);
      setAuthStatus("guest");
      window.location.href = AUTH_WEB + "/login";
    } catch {
      setPlaybackError("No se pudo confirmar el cierre de sesión. Comprueba tu conexión e inténtalo de nuevo.");
    }
  }

  const libraryTracks = favorites;
  const recentTracks = recent;
  const displayName = session?.user.full_name || "Invitado";
  const authLabel = authStatus === "authenticated" ? "Sesión activa" : authStatus === "loading" ? "Comprobando sesión" : authStatus === "unavailable" ? "Sesión no disponible" : "Modo invitado";
  const progress = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <main className="dashboard-shell">
      <audio
        ref={audioRef}
        preload="none"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
        onLoadedMetadata={(event) => setDuration(event.currentTarget.duration || 0)}
        onEnded={() => { setPlaying(false); setCurrentTime(0); }}
        onError={() => { setPlaying(false); setPlaybackError("El audio se interrumpió o el enlace temporal expiró. Intenta reproducirlo otra vez."); }}
      />

      <aside className="sidebar">
        <button className="brand brand-button" onClick={() => setTab("inicio")} aria-label="Ir al inicio">
          <span className="brand-mark">K<span>F</span></span><span>Kuban<span className="brand-accent">Fy</span><small>SONIDO SIN FRONTERAS</small></span>
        </button>
        <div className="side-label">TU ESPACIO</div>
        <nav className="side-nav" aria-label="Navegación principal">
          {nav.map((item) => (
            <button key={item.id} className={tab === item.id ? "nav-item active" : "nav-item"} onClick={() => { setTab(item.id); setProfileOpen(false); }}>
              <span className="nav-glyph">{item.glyph}</span>{item.label}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-note"><span className="note-orb">✳</span><p>La música que llevas<br />también es tu hogar.</p></div>
          <button className="account-button" onClick={() => setProfileOpen(!profileOpen)}>
            <span className="avatar">{displayName.slice(0, 1).toUpperCase()}</span>
            <span className="account-copy"><strong>{displayName}</strong><small>{authLabel}</small></span>
            <span className="chevron">⌄</span>
          </button>
          {profileOpen && (
            <div className="account-popover">
              <button onClick={() => { setTab("perfil"); setProfileOpen(false); }}>Ver perfil</button>
              {authStatus === "authenticated" ? <button onClick={logout}>Cerrar sesión</button> : <a href={AUTH_WEB + "/login"} target="_blank" rel="noreferrer">Iniciar sesión</a>}
            </div>
          )}
        </div>
      </aside>

      <section className="main-column">
        <header className="topbar">
          <button className="mobile-brand" onClick={() => setTab("inicio")} aria-label="Ir al inicio">
            <span className="brand-mark">K<span>F</span></span><strong>Kuban<span className="brand-accent">Fy</span></strong>
          </button>
          <label className="search-box">
            <Icon name="search" />
            <input value={query} onChange={(event) => { setQuery(event.target.value); if (event.target.value) setTab("buscar"); }} placeholder="Busca canciones y artistas..." aria-label="Buscar música" />
            <kbd>⌘ K</kbd>
          </label>
          <div className="top-actions">
            <span className="country-label">Música de</span>
            <select aria-label="País de contenido" value={country} onChange={(event) => { localCountryPreference.current = true; setCountry(event.target.value); }}>
              <option value="CU">🇨🇺 Cuba</option><option value="US">🇺🇸 Estados Unidos</option><option value="ES">🇪🇸 España</option><option value="PR">🇵🇷 Puerto Rico</option><option value="MX">🇲🇽 México</option>
            </select>
            <button className="top-avatar" aria-label="Abrir perfil" onClick={() => setTab("perfil")}>{displayName.slice(0, 1).toUpperCase()}</button>
          </div>
        </header>

        <div className="content">
          {tab === "inicio" && (
            <>
              <section className="welcome-row">
                <div><div className="eyebrow"><span className="eyebrow-dot" /> TU PUNTO DE ENCUENTRO</div><h1>Hola, <em>{session?.user.full_name.split(" ")[0] || "bienvenido"}.</em></h1><p>Tu cultura. Tu sonido. Tu lugar.</p></div>
                <div className="welcome-stamp">K<span>F</span><i>✳</i></div>
              </section>
              <section className="feature-card">
                <div className="feature-copy"><span className="feature-kicker">DESCUBRIMIENTO DEL CATÁLOGO</span><h2>Los sonidos de<br /><em>{countryName}</em></h2><p>Explora canciones y artistas que forman parte del catálogo disponible.</p><button className="feature-button" onClick={() => { setTab("buscar"); setQuery(""); }}>Buscar música <Icon name="arrow" /></button></div>
                <div className="feature-art"><div className="sun-disc" /><div className="art-line line-one" /><div className="art-line line-two" /><span className="art-caption">CULTURA<br />EN MOVIMIENTO</span></div>
              </section>

              <section className="section-block">
                <div className="section-heading"><div><span className="section-overline">TU ACTIVIDAD EN ESTE DISPOSITIVO</span><h2>Reproducido recientemente</h2></div><button className="text-action" onClick={() => setTab("biblioteca")}>Ver biblioteca <Icon name="arrow" /></button></div>
                {recentTracks.length ? <div className="track-grid">{recentTracks.slice(0, 4).map((track) => <TrackCard key={track.id} track={track} favorite={favorites.some((item) => item.id === track.id)} onFavorite={() => toggleFavorite(track)} onPlay={() => void playTrack(track)} />)}</div> : <div className="empty-state compact-empty"><span>♫</span><h3>Aún no has reproducido música</h3><p>Cuando reproduzcas canciones, aparecerán aquí en este dispositivo.</p></div>}
              </section>

              <section className="section-block">
                <div className="section-heading"><div><span className="section-overline">DATOS EN VIVO DEL API</span><h2>Lo más escuchado en {countryName}</h2></div><span className="pill">{homeState === "ready" ? homeTracks.length + " canciones" : "Catálogo"}</span></div>
                {homeState === "loading" && <div className="empty-state compact-empty"><h3>Consultando el catálogo…</h3><p>Estamos cargando los datos del servicio de KubanFy.</p></div>}
                {homeState === "error" && <div className="empty-state compact-empty"><h3>No pudimos cargar el catálogo</h3><p>{homeError}</p><button className="text-action" onClick={() => setHomeReloadKey((value) => value + 1)}>Reintentar <Icon name="refresh" /></button></div>}
                {homeState === "ready" && (homeTracks.length ? <div className="wide-track-list">{homeTracks.map((track, index) => <TrackRow key={track.id} track={track} index={track.rank || index + 1} favorite={favorites.some((item) => item.id === track.id)} onFavorite={() => toggleFavorite(track)} onPlay={() => void playTrack(track)} />)}</div> : <div className="empty-state compact-empty"><h3>Aún no hay canciones publicadas</h3><p>El catálogo de este país todavía no contiene canciones disponibles.</p></div>)}
              </section>

              <section className="section-block">
                <div className="section-heading"><div><span className="section-overline">ESCENA MUSICAL</span><h2>Artistas locales</h2></div></div>
                {homeState === "ready" && home?.local_artists?.length ? <div className="artist-chip-list">{home.local_artists.map((artist) => <div className="artist-chip" key={artist.id}><span>{artist.name.slice(0, 1).toUpperCase()}</span><strong>{artist.name}</strong>{artist.verified && <small>Verificado</small>}</div>)}</div> : <p className="page-intro">No hay artistas locales publicados para este país.</p>}
              </section>
            </>
          )}

          {tab === "buscar" && (
            <section className="page-panel">
              <div className="eyebrow"><span className="eyebrow-dot" /> DESCUBRIMIENTO</div>
              <h1>Encuentra tu <em>sonido.</em></h1>
              <p className="page-intro">Búsqueda conectada al servicio de música de KubanFy.</p>
              <label className="search-large"><Icon name="search" /><input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="¿Qué quieres escuchar?" /></label>
              <div className="section-heading search-results-head"><div><span className="section-overline">RESULTADOS DEL SERVICIO</span><h2>{query.trim() ? "Resultados para “" + query.trim() + "”" : "Escribe para buscar música"}</h2></div>{searchState === "ready" && <span className="pill">{searchResults.length} resultados</span>}</div>
              {searchState === "idle" && <div className="empty-state"><span>⌕</span><h3>Busca una canción o artista</h3><p>Los resultados se consultan en el catálogo y los proveedores configurados.</p></div>}
              {searchState === "loading" && <div className="empty-state"><h3>Buscando…</h3><p>Consultando el servicio de música.</p></div>}
              {searchState === "error" && <div className="empty-state"><h3>No se pudo completar la búsqueda</h3><p>{searchError}</p><button className="text-action" onClick={() => setQuery((value) => value + " ")}>Reintentar</button></div>}
              {searchState === "ready" && searchResults.length > 0 && <div className="track-grid">{searchResults.map((track) => <TrackCard key={track.id} track={track} favorite={favorites.some((item) => item.id === track.id)} onFavorite={() => toggleFavorite(track)} onPlay={() => void playTrack(track)} />)}</div>}
              {searchState === "ready" && searchResults.length === 0 && <div className="empty-state"><span>⌕</span><h3>No encontramos resultados</h3><p>Prueba con otro nombre o artista.</p><button className="text-action" onClick={() => setQuery("")}>Limpiar búsqueda</button></div>}
            </section>
          )}

          {tab === "biblioteca" && (
            <section className="page-panel">
              <div className="eyebrow"><span className="eyebrow-dot" /> TU COLECCIÓN</div>
              <h1>Tu música, <em>tu mundo.</em></h1>
              <p className="page-intro">Tus canciones guardadas localmente en este navegador.</p>
              <div className="library-summary"><div><strong>{favorites.length.toString().padStart(2, "0")}</strong><span>Favoritos locales</span></div><div><strong>{recent.length.toString().padStart(2, "0")}</strong><span>Reproducidas aquí</span></div><div><strong>{session ? "Sí" : "No"}</strong><span>Sesión de cuenta</span></div></div>
              <div className="section-heading"><div><span className="section-overline">GUARDADAS EN ESTE DISPOSITIVO</span><h2>Favoritos</h2></div></div>
              {favorites.length ? <div className="wide-track-list">{favorites.map((track, index) => <TrackRow key={track.id} track={track} index={index + 1} favorite onFavorite={() => toggleFavorite(track)} onPlay={() => void playTrack(track)} />)}</div> : <div className="empty-state"><span>♡</span><h3>Tu biblioteca empieza aquí</h3><p>Guarda canciones con el corazón para encontrarlas en este dispositivo.</p><button className="text-action" onClick={() => setTab("buscar")}>Descubrir música <Icon name="arrow" /></button></div>}
              <div className="prototype-note">Estos favoritos no se sincronizan todavía con tu cuenta. La API de biblioteca exige un token Bearer distinto de la cookie de sesión que emite auth-v2; no mostraremos datos locales como si fueran favoritos sincronizados.</div>
            </section>
          )}

          {tab === "perfil" && (
            <section className="page-panel profile-page">
              <div className="eyebrow"><span className="eyebrow-dot" /> TU CUENTA</div>
              <h1>Tu espacio, <em>tus reglas.</em></h1>
              <p className="page-intro">Información consultada desde tu sesión de KubanFy.</p>
              {authStatus === "loading" && <div className="empty-state compact-empty"><h3>Comprobando tu sesión…</h3></div>}
              {authStatus === "unavailable" && <div className="empty-state compact-empty"><h3>No se pudo consultar tu sesión</h3><p>Comprueba la conexión y vuelve a intentarlo.</p><button className="text-action" onClick={() => void loadSession()}>Reintentar <Icon name="refresh" /></button></div>}
              {authStatus === "guest" && <div className="profile-card"><div className="profile-avatar">K</div><div><h2>Estás navegando como invitado</h2><p>Inicia sesión para consultar los datos de tu cuenta.</p><a className="outline-button inline-button" href={AUTH_WEB + "/login"} target="_blank" rel="noreferrer">Iniciar sesión <Icon name="arrow" /></a></div></div>}
              {authStatus === "authenticated" && session && (
                <>
                  <div className="profile-card"><div className="profile-avatar">{session.user.full_name.slice(0, 1).toUpperCase()}</div><div><h2>{session.user.full_name}</h2><p>{session.user.email}</p><span className="pill">Cuenta verificada por auth-v2</span></div></div>
                  <div className="settings-card"><div><strong>País de origen</strong><p>Dato registrado en tu cuenta.</p></div><span className="pill">{session.user.country_of_origin}</span></div>
                  <div className="settings-card"><div><strong>Roles</strong><p>Permisos devueltos por el servicio de autenticación.</p></div><span className="pill">{session.user.roles.length ? session.user.roles.join(", ") : "Usuario"}</span></div>
                  <div className="settings-card"><div><strong>Sesión válida hasta</strong><p>Fecha de expiración devuelta por auth-v2.</p></div><span className="pill">{new Date(session.session.expires_at).toLocaleString("es-ES")}</span></div>
                  <section className="settings-card security-management">
                    <div className="security-heading"><div><strong>Seguridad de la cuenta</strong><p>Gestiona hasta tres dispositivos y las sesiones que tienen acceso a tu cuenta.</p></div><button className="outline-button" onClick={() => void loadSecurity()} disabled={securityState === "loading"}>{securityState === "loading" ? "Actualizando…" : "Actualizar"}</button></div>
                    {securityState === "loading" && <p>Consultando dispositivos y sesiones…</p>}
                    {securityState === "error" && <div role="alert"><p>{securityError}</p><button className="text-action" onClick={() => void loadSecurity()}>Reintentar</button></div>}
                    {securityState === "ready" && <>
                      <div className="security-subheading"><strong>Dispositivos ({devices.length}/3)</strong><small>Revocar un dispositivo cierra todas sus sesiones.</small></div>
                      {devices.length === 0 && <p>No hay dispositivos registrados.</p>}
                      {devices.map((device) => <div className="security-row" key={device.id}>
                        <div><strong>{device.name}</strong><small>{device.is_current ? "Este dispositivo · " : ""}{device.last_country || "Ubicación desconocida"} · {device.active_sessions} sesión(es)</small><small>Última actividad: {new Date(device.last_seen_at).toLocaleString("es-ES")}</small></div>
                        <button className="outline-button danger-button" disabled={securityBusyId === device.id} onClick={() => void revokeManagedDevice(device)}>{securityBusyId === device.id ? "Revocando…" : "Revocar"}</button>
                      </div>)}
                      <div className="security-subheading"><strong>Sesiones activas ({managedSessions.length})</strong><small>Puedes cerrar una sesión sin revocar todo el dispositivo.</small></div>
                      {managedSessions.length === 0 && <p>No hay sesiones activas.</p>}
                      {managedSessions.map((item) => <div className="security-row" key={item.id}>
                        <div><strong>{item.is_current ? "Sesión actual" : "Otra sesión"}</strong><small>{item.last_country || "Ubicación desconocida"} · {item.last_ip || "IP desconocida"}</small><small>Última actividad: {new Date(item.last_seen_at).toLocaleString("es-ES")} · Expira: {new Date(item.expires_at).toLocaleDateString("es-ES")}</small></div>
                        <button className="outline-button danger-button" disabled={securityBusyId === item.id} onClick={() => void revokeManagedSession(item)}>{securityBusyId === item.id ? "Cerrando…" : "Cerrar sesión"}</button>
                      </div>)}
                    </>}
                    {securityError && securityState !== "error" && <p role="alert">{securityError}</p>}
                  </section>
                  <div className="settings-card"><div><strong>Estado Premium</strong><p>La consulta de entitlements aún requiere unificar la identidad entre auth-v2 y el API de música.</p></div><span className="pill">No disponible</span></div>
                  <div className="settings-card"><div><strong>Sesión</strong><p>Cerrar la sesión segura del servicio de autenticación.</p></div><button className="outline-button" onClick={logout}>Cerrar sesión</button></div>
                </>
              )}
              <div className="settings-card"><div><strong>País de contenido</strong><p>Preferencia local usada para consultar el catálogo. Todavía no se sincroniza con el perfil.</p></div><select value={country} onChange={(event) => { localCountryPreference.current = true; setCountry(event.target.value); }}><option value="CU">🇨🇺 Cuba</option><option value="US">🇺🇸 Estados Unidos</option><option value="ES">🇪🇸 España</option><option value="PR">🇵🇷 Puerto Rico</option><option value="MX">🇲🇽 México</option></select></div>
            </section>
          )}

          <footer className="content-footer"><span>© KUBANFY 2</span><span>HECHO CON RITMO <b>✳</b></span></footer>
        </div>
      </section>

      <nav className="mobile-nav" aria-label="Navegación móvil">
        {nav.map((item) => <button key={item.id} className={tab === item.id ? "mobile-nav-item active" : "mobile-nav-item"} onClick={() => setTab(item.id)}><span>{item.glyph}</span><small>{item.id === "biblioteca" ? "Biblioteca" : item.label}</small></button>)}
      </nav>

      {playbackError && <div className="toast" role="status"><span>{playbackError}</span><button onClick={() => setPlaybackError("")} aria-label="Cerrar aviso">×</button></div>}
      <div className="player-bar">
        <div className="player-current">{current ? <><Cover track={current} size="small" /><div className="player-track"><strong>{current.title}</strong><small>{current.artist}</small></div></> : <div className="player-track"><strong>KubanFy</strong><small>Selecciona una canción del catálogo</small></div>}</div>
        <button className={current && favorites.some((item) => item.id === current.id) ? "player-heart loved" : "player-heart"} aria-label="Guardar canción en este dispositivo" disabled={!current} onClick={() => current && toggleFavorite(current)}><Icon name="heart" /></button>
        <div className="player-controls">
          <button className="player-play" aria-label={playing ? "Pausar" : "Reproducir"} disabled={!current || playbackBusy} onClick={() => void togglePlayback()}><Icon name={playing ? "pause" : "play"} /></button>
          {playbackBusy && <span className="player-loading">Preparando audio…</span>}
        </div>
        <div className="player-progress" role="progressbar" aria-label="Progreso de reproducción" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)}><span style={{ width: progress + "%" }} /><i style={{ left: progress + "%" }} /></div>
        <span className="player-duration">{duration > 0 ? durationLabel(currentTime) + " / " + durationLabel(duration) : current ? durationLabel(current.durationSeconds) : "—"}</span>
      </div>
    </main>
  );
}
