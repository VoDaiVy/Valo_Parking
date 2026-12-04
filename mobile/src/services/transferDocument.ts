import { Platform } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { apiClient } from '@/services/api/client';

// Download through the authenticated client (including token refresh), never
// put a bearer token in a browser URL or send an unauthenticated PDF link.
export async function shareTransferDocument(transferId: string) {
  const data = await apiClient.get<ArrayBuffer>(
    `/membership-entitlement-transfers/${encodeURIComponent(transferId)}/pdf`,
    { responseType: 'arraybuffer' },
  );
  const bytes = new Uint8Array(data);
  if (String.fromCharCode(...bytes.slice(0, 5)) !== '%PDF-') {
    throw new Error('Unable to open PDF');
  }
  const filename = `VALO-transfer-${transferId.replace(/[^a-zA-Z0-9_-]/g, '')}.pdf`;
  if (Platform.OS === 'web') {
    const url = URL.createObjectURL(new Blob([data], { type: 'application/pdf' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    return;
  }
  if (!(await Sharing.isAvailableAsync())) throw new Error('Unable to open PDF');
  const directory = new Directory(Paths.cache, 'valo-transfer-documents');
  directory.create({ idempotent: true });
  // The Android recipient can still be reading after the chooser closes.
  // Keep successful shares for a day instead of deleting them immediately.
  for (const cached of directory.list()) {
    if (cached instanceof File && cached.modificationTime !== null &&
        cached.modificationTime < Date.now() - 86400000) cached.delete();
  }
  const file = new File(directory, `${Date.now()}-${filename}`);
  try {
    file.create({ overwrite: true });
    file.write(bytes);
    await Sharing.shareAsync(file.uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf' });
  } catch (error) {
    if (file.exists) file.delete();
    throw error;
  }
}
