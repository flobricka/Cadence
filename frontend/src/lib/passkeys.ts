import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
  WebAuthnError,
} from "@simplewebauthn/browser";
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/browser";

import { api } from "../api/client";
import type { Passkey, User } from "../api/types";

export function passkeysSupported(): boolean {
  return typeof window !== "undefined" && browserSupportsWebAuthn();
}

export function describePasskeyError(err: unknown): string {
  if (err instanceof WebAuthnError) {
    if (err.code === "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY" && err.cause instanceof Error) {
      const name = err.cause.name;
      if (name === "NotAllowedError") {
        return "Passkey ceremony was cancelled or timed out.";
      }
      if (name === "InvalidStateError") {
        return "This passkey is already registered on this device.";
      }
      return err.cause.message || "Passkey request failed.";
    }
    if (err.code === "ERROR_AUTHENTICATOR_GENERAL_ERROR") {
      return "Authenticator could not complete the passkey request.";
    }
    return err.message || "Passkey request failed.";
  }
  if (err instanceof DOMException) {
    if (err.name === "NotAllowedError") {
      return "Passkey ceremony was cancelled or timed out.";
    }
    if (err.name === "InvalidStateError") {
      return "This passkey is already registered on this device.";
    }
  }
  if (err instanceof Error) return err.message;
  return "Passkey request failed.";
}

export async function registerPasskey(label?: string | null): Promise<Passkey> {
  const optionsJSON =
    (await api.passkeyRegisterOptions()) as PublicKeyCredentialCreationOptionsJSON;
  const credential: RegistrationResponseJSON = await startRegistration({ optionsJSON });
  return api.passkeyRegisterVerify(credential, label);
}

export async function authenticateWithPasskey(): Promise<User> {
  const optionsJSON =
    (await api.passkeyLoginOptions()) as PublicKeyCredentialRequestOptionsJSON;
  const credential: AuthenticationResponseJSON = await startAuthentication({ optionsJSON });
  return api.passkeyLoginVerify(credential);
}
