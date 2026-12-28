import { isUsingMockBackend } from "@/lib/api/module1";
import { getApiBaseUrl } from "@/lib/api/overview";
import type { MockApiResponse } from "@/lib/mock/module1MockServer";
import {
  mockCompareAttributeVersions,
  mockCreateAttribute,
  mockCreateAttributeVersion,
  mockCreateFormat,
  mockDeactivateAttribute,
  mockGetAttributeDetail,
  mockListAttributes,
  mockListFormats,
  mockSaveFormatMappings,
  mockUpdateAttribute,
  type AttributeDefinitionVersion,
  type AttributeRecord,
  type CreateAttributeInput,
  type FormatMappingRecord,
  type ListAttributesFilter,
  type ReportFormatRecord,
  type UpdateAttributeInput,
  type VersionComparisonResult,
  type VersionDiffField,
} from "@/lib/mock/module2MockServer";

export type {
  AttributeDefinitionVersion,
  AttributeRecord,
  CreateAttributeInput,
  FormatMappingRecord,
  ListAttributesFilter,
  ReportFormatRecord,
  UpdateAttributeInput,
  VersionComparisonResult,
  VersionDiffField,
};

/**
 * Module 2 endpoints are currently PROPOSED and mocked in non-production when
 * NEXT_PUBLIC_API_BASE_URL is unset. When running against a real backend that
 * does not yet support them, screens hide mock-only actions cleanly.
 */
export function isModule2MockAvailable(): boolean {
  return isUsingMockBackend() && !getApiBaseUrl();
}

function unconfiguredModule2<T>(): MockApiResponse<T> {
  return {
    ok: false,
    status: 501,
    errorCode: "not_implemented",
    error:
      "Element Registry endpoints are not yet enabled on this backend (see docs/module-2-proposed-api.md).",
  };
}

export async function listAttributesModule2(filter: ListAttributesFilter = {}) {
  if (!isModule2MockAvailable()) {
    return unconfiguredModule2<{
      items: AttributeRecord[];
      formats: ReportFormatRecord[];
    }>();
  }
  return mockListAttributes(filter);
}

export async function getAttributeDetailModule2(id: string) {
  if (!isModule2MockAvailable()) {
    return unconfiguredModule2<AttributeRecord>();
  }
  return mockGetAttributeDetail(id);
}

export async function createAttributeModule2(input: CreateAttributeInput) {
  if (!isModule2MockAvailable()) {
    return unconfiguredModule2<AttributeRecord>();
  }
  return mockCreateAttribute(input);
}

export async function updateAttributeModule2(
  id: string,
  input: UpdateAttributeInput,
) {
  if (!isModule2MockAvailable()) {
    return unconfiguredModule2<AttributeRecord>();
  }
  return mockUpdateAttribute(id, input);
}

export async function createAttributeVersionModule2(
  id: string,
  input: UpdateAttributeInput & { change_note: string },
) {
  if (!isModule2MockAvailable()) {
    return unconfiguredModule2<AttributeRecord>();
  }
  return mockCreateAttributeVersion(id, input);
}

export async function compareAttributeVersionsModule2(
  id: string,
  fromVersion: number,
  toVersion: number,
) {
  if (!isModule2MockAvailable()) {
    return unconfiguredModule2<VersionComparisonResult>();
  }
  return mockCompareAttributeVersions(id, fromVersion, toVersion);
}

export async function deactivateAttributeModule2(id: string) {
  if (!isModule2MockAvailable()) {
    return unconfiguredModule2<AttributeRecord>();
  }
  return mockDeactivateAttribute(id);
}

export async function listFormatsModule2() {
  if (!isModule2MockAvailable()) {
    return unconfiguredModule2<ReportFormatRecord[]>();
  }
  return mockListFormats();
}

export async function createFormatModule2(input: {
  name: string;
  version: string;
}) {
  if (!isModule2MockAvailable()) {
    return unconfiguredModule2<ReportFormatRecord>();
  }
  return mockCreateFormat(input);
}

export async function saveFormatMappingsModule2(
  formatId: string,
  mappings: { attribute_id: string; mapped_code: string; note?: string }[],
) {
  if (!isModule2MockAvailable()) {
    return unconfiguredModule2<{ updated_count: number }>();
  }
  return mockSaveFormatMappings(formatId, mappings);
}
