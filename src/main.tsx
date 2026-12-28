import { lazy, StrictMode, Suspense, useEffect, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import '@fontsource-variable/alegreya/wght.css';
import '@fontsource-variable/alegreya/wght-italic.css';
import { installInput } from './input/controller';
import { lookForEndedGame } from './play/ended';
import { gameHost, setNavigator } from './play/pages';
import { registerServiceWorker } from './pwa/install';
import { keepScreenOn } from './pwa/wakeLock';
import { reportVisit } from './stats/report';
import { trackPixelRatio } from './ui/pixels';
import { StorageFull } from './ui/StorageFull';
import { applyTheme } from './ui/theme';
import './styles.css';

/** The build of the app this page last reloaded for, having lost a screen of it. */
const SCREEN_RELOADED_KEY = 'trx-suite:screen-reloaded-for';

/**
 * A screen, loaded when it first shows. A page left open while the server
 * moved to another build finds its screens gone, and reloads as the build
 * the server has now. Once per build, so a server that fails cannot keep it
 * reloading for ever.
 */
function screen(load: () => Promise<ComponentType>) {
    return lazy(async () => {
        try {
            return { default: await load() };
        } catch (error) {
            if (sessionStorage.getItem(SCREEN_RELOADED_KEY) === __BUILD_ID__) throw error;
            sessionStorage.setItem(SCREEN_RELOADED_KEY, __BUILD_ID__);
            location.reload();
            return new Promise<never>(() => {});
        }
    });
}

// The menu draws with three.js; a game's frame leaves all of it out, so the
// engine gets the memory.
const HomeScreen = screen(async () => (await import('./menu/HomeScreen')).HomeScreen);
const GameHost = screen(async () => (await import('./play/GameHost')).GameHost);
const PlayScreen = screen(async () => (await import('./play/PlayScreen')).PlayScreen);

/**
 * Whether this page is a game's frame inside the app's page (see
 * play/GameHost.tsx), which plays the game and nothing else.
 */
const framed = gameHost() !== null;

installInput();
if (!framed) {
    registerServiceWorker();
    reportVisit();
}
keepScreenOn();
trackPixelRatio();
applyTheme();

/** Lets pages.ts open and close games from outside the screens. */
function NavigationBridge() {
    const navigate = useNavigate();
    useEffect(() => setNavigator(navigate), [navigate]);
    return null;
}

/** A frame that ends up anywhere but a game goes back to the menu. */
function LeaveFrame() {
    useEffect(() => gameHost()?.close(), []);
    return null;
}

// The menu tells of a game the browser ended with its page, also where the page would open into that game again.
if (!framed && (await lookForEndedGame())) history.replaceState(null, '', '/');

createRoot(document.getElementById('root')!).render(
    <StrictMode>
        <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
            <Suspense fallback={null}>
                {framed ? (
                    <Routes>
                        <Route path="/play/:profileId" element={<PlayScreen />} />
                        <Route path="*" element={<LeaveFrame />} />
                    </Routes>
                ) : (
                    <>
                        <NavigationBridge />
                        <StorageFull />
                        <Routes>
                            <Route path="/" element={<HomeScreen />} />
                            <Route path="/play/:profileId" element={<GameHost />} />
                            <Route path="*" element={<Navigate to="/" replace />} />
                        </Routes>
                    </>
                )}
            </Suspense>
        </BrowserRouter>
    </StrictMode>,
);
