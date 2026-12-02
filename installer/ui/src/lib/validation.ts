import { copy, type Copy } from "../i18n";

export type AuthMode = "apiToken" | "globalApiKey";

export interface CredentialForm {
  mode: AuthMode;
  email: string;
  apiKey: string;
  token: string;
}

export interface CredentialValidation {
  ok: boolean;
  errors: Partial<Record<"email" | "apiKey" | "token", string>>;
}

export interface AdministratorForm {
  email: string;
  name: string;
  password: string;
  confirmPassword: string;
}

export interface AdministratorValidation {
  ok: boolean;
  errors: Partial<Record<keyof AdministratorForm, string>>;
}

export interface StorageClientForm {
  clientId: string;
  clientSecret: string;
}

export interface StorageClientValidation {
  ok: boolean;
  errors: Partial<Record<keyof StorageClientForm, string>>;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateStorageClient(
  form: StorageClientForm,
  messages: Copy["validation"] = copy.en.validation,
): StorageClientValidation {
  const errors: StorageClientValidation["errors"] = {};
  const clientId = form.clientId.trim();
  if (clientId.length === 0) errors.clientId = messages.storageClientId;
  else if (clientId.length < 10) errors.clientId = messages.storageClientIdShort;
  if (form.clientSecret.length === 0) errors.clientSecret = messages.storageSecret;
  else if (form.clientSecret.trim().length < 8) errors.clientSecret = messages.storageSecretShort;

  return { ok: Object.keys(errors).length === 0, errors };
}

export function validateCredentials(
  form: CredentialForm,
  messages: Copy["validation"] = copy.en.validation,
): CredentialValidation {
  const errors: CredentialValidation["errors"] = {};

  if (form.mode === "globalApiKey") {
    const email = form.email.trim();
    const apiKey = form.apiKey.trim();
    if (email.length === 0) errors.email = messages.emailRequired;
    else if (!EMAIL_RE.test(email)) errors.email = messages.emailInvalid;
    if (apiKey.length === 0) errors.apiKey = messages.apiKeyRequired;
    else if (apiKey.length < 8) errors.apiKey = messages.apiKeyShort;
    else if (/\s/.test(apiKey)) errors.apiKey = messages.apiKeyWhitespace;
  } else {
    const token = form.token.trim();
    if (token.length === 0) errors.token = messages.tokenRequired;
    else if (token.length < 8) errors.token = messages.tokenShort;
    else if (/\s/.test(token)) errors.token = messages.tokenWhitespace;
  }

  return { ok: Object.keys(errors).length === 0, errors };
}

export function validateAdministrator(
  form: AdministratorForm,
  messages: Copy["validation"] = copy.en.validation,
): AdministratorValidation {
  const errors: AdministratorValidation["errors"] = {};

  if (!EMAIL_RE.test(form.email.trim())) {
    errors.email = messages.adminEmail;
  }
  if (form.name.trim().length < 2) {
    errors.name = messages.adminName;
  }
  if (form.password.length < 12) {
    errors.password = messages.adminPassword;
  }
  if (form.confirmPassword !== form.password) {
    errors.confirmPassword = messages.adminConfirm;
  }

  return { ok: Object.keys(errors).length === 0, errors };
}
