export type TenantRecordLike = {
  status: string;
  appId?: string;
  encryptedAdminToken?: string;
};

export function tenantRecordState(
  record?: TenantRecordLike,
): "missing" | "provisioning" | "ready" | "error" {
  if (!record) return "missing";
  if (record.status === "ready" && record.appId && record.encryptedAdminToken)
    return "ready";
  if (record.status === "error") return "error";
  return "provisioning";
}
