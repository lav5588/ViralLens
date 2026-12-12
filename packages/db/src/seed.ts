import { eq } from 'drizzle-orm';
import type { Pool } from 'pg';
import { createDb, withTransaction } from './client.js';
import { documents, documentVersions, users } from './schema.js';

export const DEV_SEED_USER_EMAIL = 'demo@virallens.local';

/**
 * Idempotently seeds minimal development records without storing real credentials.
 */
export async function seedDatabase(pool: Pool): Promise<{ seeded: boolean; userId: string }> {
  const db = createDb(pool);

  return withTransaction(db, async (tx) => {
    const existing = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, DEV_SEED_USER_EMAIL))
      .limit(1);

    if (existing[0]) {
      return { seeded: false, userId: existing[0].id };
    }

    const [createdUser] = await tx
      .insert(users)
      .values({
        name: 'Demo User',
        email: DEV_SEED_USER_EMAIL,
        // Non-login placeholder hash; real password hashing is implemented in task_03.
        passwordHash: 'seeded-placeholder-not-for-login',
      })
      .returning({ id: users.id });

    if (!createdUser) {
      throw new Error('Failed to create seed user');
    }

    const [createdDocument] = await tx
      .insert(documents)
      .values({
        userId: createdUser.id,
        title: 'Sample Architecture Overview',
      })
      .returning({ id: documents.id });

    if (!createdDocument) {
      throw new Error('Failed to create seed document');
    }

    const [createdVersion] = await tx
      .insert(documentVersions)
      .values({
        documentId: createdDocument.id,
        userId: createdUser.id,
        versionNumber: 1,
        originalFilename: 'sample-architecture.pdf',
        storageKey: `seed/${createdUser.id}/${createdDocument.id}/v1.pdf`,
        mimeType: 'application/pdf',
        fileSizeBytes: 1024,
        status: 'COMPLETED',
        processedAt: new Date(),
      })
      .returning({ id: documentVersions.id });

    if (!createdVersion) {
      throw new Error('Failed to create seed document version');
    }

    await tx
      .update(documents)
      .set({ currentVersionId: createdVersion.id })
      .where(eq(documents.id, createdDocument.id));

    return { seeded: true, userId: createdUser.id };
  });
}
