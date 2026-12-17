"use client";

import { useEffect } from "react";
import { playPendingWelcome } from "@/lib/login-sounds";

/** Posé sur les tableaux de bord : joue la bienvenue à leur première ouverture après connexion. */
export function WelcomeSound() {
  useEffect(() => { playPendingWelcome(); }, []);
  return null;
}