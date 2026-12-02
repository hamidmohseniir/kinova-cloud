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

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateTokenInput(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed.length === 0) return "Enter a scoped Cloudflare API token.";
  if (trimmed.length < 8) return "This token is too short to be a Cloudflare API token.";
  if (/\s/.test(trimmed)) return "A Cloudflare API token cannot contain whitespace.";
  return null;
}

export function validateAdministrator(form: AdministratorForm): AdministratorValidation {
  const errors: AdministratorValidation["errors"] = {};

  if (!EMAIL_RE.test(form.email.trim())) {
    errors.email = "Enter a valid email address.";
  }
  if (form.name.trim().length < 2) {
    errors.name = "Enter the administrator's name.";
  }
  if (form.password.length < 12) {
    errors.password = "Use a password with at least 12 characters.";
  }
  if (form.confirmPassword !== form.password) {
    errors.confirmPassword = "The passwords do not match.";
  }

  return { ok: Object.keys(errors).length === 0, errors };
}

export function summarizePlanActions(
  actions: { action: string; destructive: boolean }[],
): { total: number; destructive: number } {
  return {
    total: actions.length,
    destructive: actions.filter((action) => action.destructive).length,
  };
}
