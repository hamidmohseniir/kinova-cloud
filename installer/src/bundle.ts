import {
  CloudflareApi,
  CloudflareProvider,
  CloudflareProvisioner,
  WranglerWorkerDeployer,
} from "@kinova/cloudflare";
import type { Manifest } from "@kinova/manifest";
import type { BundleFactory, ProviderBundle, ProviderFacade } from "./orchestrator.js";
import { stateDir } from "./paths.js";

export function createLiveDiagnostics(token: string): ProviderFacade {
  return new CloudflareProvider(new CloudflareApi({ token }));
}

export function makeLiveBundle(packageRoot: string, stateRoot = packageRoot): BundleFactory {
  const deploymentStateDir = stateDir(stateRoot);
  return (token: string, manifest: Manifest, environmentName): ProviderBundle => {
    const api = new CloudflareApi({ token });
    const environment = manifest.environments[environmentName];
    const worker = environment.workers[0];
    if (!worker) {
      throw new Error(`Environment "${environmentName}" has no worker component to deploy.`);
    }
    const deployer = new WranglerWorkerDeployer({
      cwd: stateRoot,
      resourceRoot: packageRoot,
      stateDir: deploymentStateDir,
      token,
      environmentName,
      environment,
      worker,
      resources: api,
    });
    return {
      provider: new CloudflareProvider(api),
      provisioner: new CloudflareProvisioner(api, deployer),
    };
  };
}
