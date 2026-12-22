import { labOrderService } from '../services/emrService';

/**
 * Lab report files are stored privately (the result's `fileUrl` is only a storage key),
 * so they must be fetched through the authenticated download endpoint as a blob.
 */
export const downloadLabReport = async (resultId: string, attachmentName?: string | null, testName?: string) => {
  const blob = await labOrderService.fetchResultFile(resultId);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = attachmentName || `${(testName || 'lab').replace(/\s+/g, '-')}-report`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
};
