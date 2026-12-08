# Exam Repair Export Manifest

Verified read-only export of the four `examRepair` implementation files preserving their original folder structure. No workspace files, production D1 records, or Firestore documents were modified, and nothing was deployed.

## Export Archives

- **ZIP archive:** `/.aistudio/artifacts/brain/9a5aecc8-3819-4aeb-b7e2-c6066b637cab/exam_repair_export.zip` (`40,220` bytes)
- **TAR.GZ archive:** `/.aistudio/artifacts/brain/9a5aecc8-3819-4aeb-b7e2-c6066b637cab/exam_repair_export.tar.gz` (`38,424` bytes)

## Included Files & SHA-256 Checksums

| Archive Path | Bytes | SHA-256 |
| --- | ---: | --- |
| `worker/examRepair.ts` | `37,836` | `a0c96959ef7cb311749b33bf0ec5a44e3249ec6c9200782150e00506dc042800` |
| `worker/paymentsAndAdmin.ts` | `76,571` | `7b416035a57c0a558d5e84adcc427f4074091c48ec0b9c41a8b7e1fbcf19fef4` |
| `scripts/repairOwnerModelTest2.mjs` | `16,318` | `3e14e365c775a01ee6c713366038cbf57b568000834ed694b4367e10e64fd22d` |
| `tests/examRepair.test.ts` | `45,271` | `4799606687b7de2e0acb709378bd86dc83841f60d89adcba44b345aaa33f86e7` |

Both archives were verified byte-for-byte against the source files on disk after creation.

## Extracting into `E:\Download\Sanadprepbd-d1-cache`

1. Download `exam_repair_export.zip` (or use AI Studio's **Download app** export, which already contains the same four files under those exact paths).
2. In PowerShell on Windows, extract only those four files into your local repository while preserving folders:

```powershell
Expand-Archive -Path "$HOME\Downloads\exam_repair_export.zip" -DestinationPath "E:\Download\Sanadprepbd-d1-cache" -Force
```

3. Verify the hashes locally with PowerShell if desired:

```powershell
Get-FileHash `
  "E:\Download\Sanadprepbd-d1-cache\worker\examRepair.ts", `
  "E:\Download\Sanadprepbd-d1-cache\worker\paymentsAndAdmin.ts", `
  "E:\Download\Sanadprepbd-d1-cache\scripts\repairOwnerModelTest2.mjs", `
  "E:\Download\Sanadprepbd-d1-cache\tests\examRepair.test.ts" -Algorithm SHA256
```
