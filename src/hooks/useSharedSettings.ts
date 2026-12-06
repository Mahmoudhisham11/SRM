"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useData } from "@/components/providers/DataProvider";
import { getFirebase } from "@/lib/firebase";
import { ROOT, SHARED } from "@/lib/data/firestoreRepo";

/**
 * A settings document shared by the whole team through Firestore
 * (srmVoiceLog/shared/settings/<docId>), with a copy on the device so the page
 * also works offline. If a device has a copy that the shared one doesn't
 * (e.g. saved before sharing worked), it's uploaded automatically.
 *
 * `ready` turns true once the server's answer (or a definite failure) is in:
 * until then a cached copy may still be replaced.
 */
export type SettingsSource = "loading" | "shared" | "device" | "none";
/** Why the shared copy can't be used: the rules don't allow it, or another error (code). */
export type SharedProblem = null | { kind: "rules" } | { kind: "other"; code: string };

const errCode = (e: unknown) => String((e as { code?: string })?.code ?? (e as Error)?.message ?? e);
const problemOf = (e: unknown): SharedProblem => (/permission-denied/.test(errCode(e)) ? { kind: "rules" } : { kind: "other", code: errCode(e).slice(0, 80) });

/** `toStored` / `fromStored` must be stable (module-level) functions. */
export interface SharedSettingsSpec<T> {
  docId: string;
  localKey: string;
  toStored: (v: T) => object;
  fromStored: (s: unknown) => T | null;
}

export function useSharedSettings<T>({ docId, localKey, toStored, fromStored }: SharedSettingsSpec<T>) {
  const { auth, demo } = useData();
  const [value, setValue] = useState<T | null>(null);
  const [source, setSource] = useState<SettingsSource>("loading");
  const [problem, setProblem] = useState<SharedProblem>(null);
  const [ready, setReady] = useState(false);
  const uploading = useRef(false);
  const signedIn = auth.status === "signedIn";

  const readLocal = useCallback((): T | null => {
    try {
      const raw = localStorage.getItem(localKey);
      return raw ? fromStored(JSON.parse(raw)) : null;
    } catch {
      return null;
    }
  }, [localKey, fromStored]);
  const writeLocal = useCallback(
    (v: T) => {
      try {
        localStorage.setItem(localKey, JSON.stringify(toStored(v)));
      } catch {
        /* storage full / private mode */
      }
    },
    [localKey, toStored],
  );
  const writeShared = useCallback(
    async (v: T) => {
      const { doc, setDoc } = await import("firebase/firestore");
      await setDoc(doc(getFirebase().db, ROOT, SHARED, "settings", docId), { ...toStored(v), updatedAt: Date.now() });
    },
    [docId, toStored],
  );

  useEffect(() => {
    const local = readLocal();
    if (demo || !signedIn) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setValue(local);
      setSource(local ? "device" : "none");
      setReady(true);
      return;
    }
    let unsub = () => {};
    let alive = true;
    import("firebase/firestore").then(({ doc, onSnapshot }) => {
      if (!alive) return;
      unsub = onSnapshot(
        doc(getFirebase().db, ROOT, SHARED, "settings", docId),
        { includeMetadataChanges: true },
        (snap) => {
          const fromServer = !snap.metadata.fromCache;
          const shared = snap.exists() ? fromStored(snap.data()) : null;
          if (shared) {
            setValue(shared);
            setSource("shared");
            setProblem(null);
            writeLocal(shared);
            if (fromServer) setReady(true);
            return;
          }
          // Nothing shared yet: show this device's copy and share it.
          setValue(local);
          setSource(local ? "device" : "none");
          if (!fromServer) return;
          setReady(true);
          if (local && !uploading.current) {
            uploading.current = true;
            writeShared(local)
              .then(() => setProblem(null))
              .catch((e) => setProblem(problemOf(e)))
              .finally(() => (uploading.current = false));
          }
        },
        (e) => {
          setProblem(problemOf(e));
          setValue(local);
          setSource(local ? "device" : "none");
          setReady(true);
        },
      );
    });
    // Offline: don't wait for the server forever.
    const giveUp = setTimeout(() => alive && setReady(true), 8000);
    return () => {
      alive = false;
      clearTimeout(giveUp);
      unsub();
    };
  }, [demo, signedIn, docId, readLocal, writeLocal, writeShared, fromStored]);

  const save = useCallback(
    async (next: T) => {
      setValue(next);
      writeLocal(next);
      if (demo || !signedIn) {
        setSource("device");
        return;
      }
      try {
        await writeShared(next);
        setProblem(null);
        setSource("shared");
      } catch (e) {
        setProblem(problemOf(e));
        setSource("device");
      }
    },
    [demo, signedIn, writeLocal, writeShared],
  );

  return { value, source, problem: demo ? null : problem, demo, ready, save };
}
