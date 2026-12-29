import { NotFoundException, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import type { Pool, PoolClient } from 'pg';

/** SQL that changes whenever the photo in the column does; empty when there is none. */
export const photoVersionSql = (column: string) =>
  `CASE WHEN ${column}='' THEN '' ELSE left(md5(${column}),12) END`;

/** The cover photo of one of the store's products, kept by the browser under its version. */
export async function productPhotoFile(
  database: Pick<Pool | PoolClient, 'query'>,
  res: Response,
  storeId: string,
  id: string,
  version?: string,
) {
  const row = (
    await database.query(
      `SELECT image,${photoVersionSql('image')} AS version FROM products WHERE id=$1 AND store_id=$2`,
      [id, storeId],
    )
  ).rows[0] as { image: string; version: string } | undefined;
  if (!row?.image) throw new NotFoundException('Product photo not found.');
  if (version === row.version)
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
  return new StreamableFile(Buffer.from(row.image.slice(row.image.indexOf(',') + 1), 'base64'), {
    type: 'image/jpeg',
  });
}
