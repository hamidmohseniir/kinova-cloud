import { z } from "zod";

const SEMVER_RE =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

export const semverSchema = z
  .string()
  .regex(SEMVER_RE, "must be a semantic version such as 0.1.0");

const identifierSchema = z
  .string()
  .min(2)
  .max(40)
  .regex(/^[a-z][a-z0-9-]*$/, "must be lowercase letters, digits, or hyphens");

// Binding and secret names become environment identifiers in the worker.
const bindingNameSchema = z
  .string()
  .min(2)
  .max(64)
  .regex(/^[A-Za-z][A-Za-z0-9_-]*$/, "must be letters, digits, hyphens, or underscores");

const resourceNameSchema = z
  .string()
  .min(3)
  .max(63)
  .regex(/^[a-z][a-z0-9-]*$/, "must be a valid Cloudflare resource name");

const bindingSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("d1"),
    name: bindingNameSchema,
    database: identifierSchema,
  }),
  z.strictObject({
    type: z.literal("r2"),
    name: bindingNameSchema,
    bucket: identifierSchema,
  }),
  z.strictObject({
    type: z.literal("secret"),
    name: bindingNameSchema,
  }),
  z.strictObject({
    type: z.literal("plain"),
    name: bindingNameSchema,
    value: z.string().max(512),
  }),
]);

export const workerSchema = z.strictObject({
  id: identifierSchema,
  kind: z.literal("worker"),
  version: semverSchema,
  entry: z.string().min(1),
  compatibilityDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "must be an ISO date (YYYY-MM-DD)"),
  dependsOn: z.array(identifierSchema).default([]),
  bindings: z.array(bindingSchema).default([]),
  healthPath: z.string().regex(/^\//).default("/health"),
  readyPath: z.string().regex(/^\//).default("/ready"),
});

export const databaseSchema = z.strictObject({
  id: identifierSchema,
  kind: z.literal("database"),
  version: semverSchema,
  databaseName: resourceNameSchema,
  migrationsDir: z.string().min(1),
  schemaVersion: z.number().int().min(0),
});

export const bucketSchema = z.strictObject({
  id: identifierSchema,
  kind: z.literal("bucket"),
  version: semverSchema,
  bucketName: resourceNameSchema,
  access: z.enum(["private", "public-read"]).default("private"),
});

// Secrets are referenced by name only. Values are never part of the manifest.
export const secretSchema = z.strictObject({
  name: bindingNameSchema,
  description: z.string().max(200).optional(),
});

export const healthCheckSchema = z.strictObject({
  component: identifierSchema,
  path: z.string().regex(/^\//),
  expectStatus: z.number().int().min(100).max(599),
});

export const environmentSchema = z.strictObject({
  description: z.string().default(""),
  disabled: z.array(identifierSchema).default([]),
  workers: z.array(workerSchema).default([]),
  databases: z.array(databaseSchema).default([]),
  buckets: z.array(bucketSchema).default([]),
  secrets: z.array(secretSchema).default([]),
  migrations: z.strictObject({
    directory: z.string().min(1),
    version: z.number().int().min(0),
  }),
  healthChecks: z.array(healthCheckSchema).default([]),
});

export const manifestSchema = z.strictObject({
  schemaVersion: z.literal(1),
  product: z.strictObject({
    name: z.string().min(1),
    version: semverSchema,
  }),
  compatibleInstaller: z.strictObject({
    min: semverSchema,
    maxExclusive: semverSchema.optional(),
  }),
  environments: z.strictObject({
    development: environmentSchema,
    staging: environmentSchema,
    production: environmentSchema,
  }),
});

export type Binding = z.infer<typeof bindingSchema>;
export type WorkerComponent = z.infer<typeof workerSchema>;
export type DatabaseComponent = z.infer<typeof databaseSchema>;
export type BucketComponent = z.infer<typeof bucketSchema>;
export type SecretComponent = z.infer<typeof secretSchema>;
export type HealthCheck = z.infer<typeof healthCheckSchema>;
export type Environment = z.infer<typeof environmentSchema>;
export type Manifest = z.infer<typeof manifestSchema>;
export type EnvironmentName = keyof Manifest["environments"];

export const environmentNames = ["development", "staging", "production"] as const;

export function isEnvironmentName(value: string): value is EnvironmentName {
  return (environmentNames as readonly string[]).includes(value);
}
