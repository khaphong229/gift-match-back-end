import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { slugifyCatalogText } from '../../common/utils/catalog-text.util';
import { LEGACY_ENGLISH_TO_VIETNAMESE_RELATIONSHIP_SLUG } from '../../common/utils/catalog-url.util';
import {
  getPgConstraintCode,
  isValidPgInt4Id,
} from '../../common/utils/catalog-validation.util';
import { GiftMeaningEntity, TagEntity } from '../../entities';
import {
  CatalogMeaningSummary,
  CatalogTagSummary,
  CreateGiftMeaningDto,
  CreateTagDto,
  UpdateGiftMeaningDto,
  UpdateTagDto,
} from './dto/taxonomy.dto';

function normalizeTagCategory(rawCategory: string): string {
  const upper = rawCategory.trim().toUpperCase();
  return upper === 'RECIPIENT' ? 'RELATIONSHIP' : upper;
}

@Injectable()
export class TaxonomyService {
  constructor(
    @InjectRepository(TagEntity)
    private readonly tagRepo: Repository<TagEntity>,
    @InjectRepository(GiftMeaningEntity)
    private readonly meaningRepo: Repository<GiftMeaningEntity>,
  ) {}

  async listTags(): Promise<CatalogTagSummary[]> {
    const tags = await this.tagRepo.find({
      where: { isActive: true },
      order: { category: 'ASC', id: 'ASC' },
    });
    const activeSlugs = new Set(tags.map((tag) => tag.slug));
    return tags
      .filter((tag) => {
        const canonicalViSlug =
          LEGACY_ENGLISH_TO_VIETNAMESE_RELATIONSHIP_SLUG[tag.slug];
        return !(canonicalViSlug && activeSlugs.has(canonicalViSlug));
      })
      .map((tag) => ({
        id: tag.id,
        name: tag.name,
        slug: tag.slug,
        category: normalizeTagCategory(tag.category),
        isActive: tag.isActive,
      }));
  }

  async listMeanings(): Promise<CatalogMeaningSummary[]> {
    const meanings = await this.meaningRepo.find({
      where: { isActive: true },
      order: { id: 'ASC' },
    });
    return meanings.map((meaning) => ({
      id: meaning.id,
      name: meaning.name,
      slug: meaning.slug,
      description: meaning.description,
      defaultQuote: meaning.defaultQuote,
      isActive: meaning.isActive,
    }));
  }

  async listAdminTags(): Promise<CatalogTagSummary[]> {
    const tags = await this.tagRepo.find({
      order: { category: 'ASC', id: 'ASC' },
    });
    return tags.map((tag) => ({
      id: tag.id,
      name: tag.name,
      slug: tag.slug,
      category: tag.category,
      isActive: tag.isActive,
    }));
  }

  async createTag(dto: CreateTagDto): Promise<CatalogTagSummary> {
    const slug = slugifyCatalogText(dto.slug?.trim() || dto.name).slice(0, 120);
    const duplicate = await this.tagRepo.findOne({ where: { slug } });
    if (duplicate) {
      throw new ConflictException({
        errorCode: 'DUPLICATE_TAG_SLUG',
        message: `Slug Tag '${slug}' đã tồn tại.`,
      });
    }
    try {
      const saved = await this.tagRepo.save({
        name: dto.name.trim(),
        slug,
        category: normalizeTagCategory(dto.category),
        isActive: dto.isActive ?? true,
      });
      return {
        id: saved.id,
        name: saved.name,
        slug: saved.slug,
        category: saved.category,
        isActive: saved.isActive,
      };
    } catch (error) {
      if (getPgConstraintCode(error) === '23505') {
        throw new ConflictException({
          errorCode: 'DUPLICATE_TAG_SLUG',
          message: `Slug Tag '${slug}' đã tồn tại.`,
        });
      }
      throw error;
    }
  }

  async updateTag(id: number, dto: UpdateTagDto): Promise<CatalogTagSummary> {
    if (!isValidPgInt4Id(id)) {
      throw new NotFoundException({
        errorCode: 'TAG_NOT_FOUND',
        message: `Không tìm thấy Tag #${id}`,
      });
    }
    const existing = await this.tagRepo.findOne({ where: { id } });
    if (!existing) {
      throw new NotFoundException({
        errorCode: 'TAG_NOT_FOUND',
        message: `Không tìm thấy Tag #${id}`,
      });
    }
    const nextSlug =
      dto.slug !== undefined && dto.slug.trim().length > 0
        ? slugifyCatalogText(dto.slug).slice(0, 120)
        : existing.slug;
    if (nextSlug !== existing.slug) {
      const duplicate = await this.tagRepo.findOne({
        where: { slug: nextSlug },
      });
      if (duplicate) {
        throw new ConflictException({
          errorCode: 'DUPLICATE_TAG_SLUG',
          message: `Slug Tag '${nextSlug}' đã tồn tại.`,
        });
      }
    }

    try {
      const saved = await this.tagRepo.save({
        ...existing,
        name: dto.name !== undefined ? dto.name.trim() : existing.name,
        slug: nextSlug,
        category:
          dto.category !== undefined
            ? normalizeTagCategory(dto.category)
            : normalizeTagCategory(existing.category),
        isActive: dto.isActive ?? existing.isActive,
      });
      return {
        id: saved.id,
        name: saved.name,
        slug: saved.slug,
        category: saved.category,
        isActive: saved.isActive,
      };
    } catch (error) {
      if (getPgConstraintCode(error) === '23505') {
        throw new ConflictException({
          errorCode: 'DUPLICATE_TAG_SLUG',
          message: `Slug Tag '${nextSlug}' đã tồn tại.`,
        });
      }
      throw error;
    }
  }

  async deleteTag(id: number): Promise<{ deleted: boolean; id: number }> {
    if (!isValidPgInt4Id(id)) {
      throw new NotFoundException({
        errorCode: 'TAG_NOT_FOUND',
        message: `Không tìm thấy Tag #${id}`,
      });
    }
    const existing = await this.tagRepo.findOne({ where: { id } });
    if (!existing) {
      throw new NotFoundException({
        errorCode: 'TAG_NOT_FOUND',
        message: `Không tìm thấy Tag #${id}`,
      });
    }
    await this.tagRepo.delete({ id });
    return { deleted: true, id };
  }

  async listAdminMeanings(): Promise<CatalogMeaningSummary[]> {
    const meanings = await this.meaningRepo.find({ order: { id: 'ASC' } });
    return meanings.map((meaning) => ({
      id: meaning.id,
      name: meaning.name,
      slug: meaning.slug,
      description: meaning.description,
      defaultQuote: meaning.defaultQuote,
      isActive: meaning.isActive,
    }));
  }

  async createMeaning(
    dto: CreateGiftMeaningDto,
  ): Promise<CatalogMeaningSummary> {
    const slug = slugifyCatalogText(dto.slug?.trim() || dto.name).slice(0, 120);
    const duplicate = await this.meaningRepo.findOne({ where: { slug } });
    if (duplicate) {
      throw new ConflictException({
        errorCode: 'DUPLICATE_MEANING_SLUG',
        message: `Slug Ý nghĩa '${slug}' đã tồn tại.`,
      });
    }
    try {
      const saved = await this.meaningRepo.save({
        name: dto.name.trim(),
        slug,
        description: dto.description.trim(),
        defaultQuote: dto.defaultQuote?.trim() ?? null,
        isActive: dto.isActive ?? true,
      });
      return {
        id: saved.id,
        name: saved.name,
        slug: saved.slug,
        description: saved.description,
        defaultQuote: saved.defaultQuote,
        isActive: saved.isActive,
      };
    } catch (error) {
      if (getPgConstraintCode(error) === '23505') {
        throw new ConflictException({
          errorCode: 'DUPLICATE_MEANING_SLUG',
          message: `Slug Ý nghĩa '${slug}' đã tồn tại.`,
        });
      }
      throw error;
    }
  }

  async updateMeaning(
    id: number,
    dto: UpdateGiftMeaningDto,
  ): Promise<CatalogMeaningSummary> {
    if (!isValidPgInt4Id(id)) {
      throw new NotFoundException({
        errorCode: 'MEANING_NOT_FOUND',
        message: `Không tìm thấy Ý nghĩa #${id}`,
      });
    }
    const existing = await this.meaningRepo.findOne({ where: { id } });
    if (!existing) {
      throw new NotFoundException({
        errorCode: 'MEANING_NOT_FOUND',
        message: `Không tìm thấy Ý nghĩa #${id}`,
      });
    }
    const nextSlug =
      dto.slug !== undefined && dto.slug.trim().length > 0
        ? slugifyCatalogText(dto.slug).slice(0, 120)
        : existing.slug;
    if (nextSlug !== existing.slug) {
      const duplicate = await this.meaningRepo.findOne({
        where: { slug: nextSlug },
      });
      if (duplicate) {
        throw new ConflictException({
          errorCode: 'DUPLICATE_MEANING_SLUG',
          message: `Slug Ý nghĩa '${nextSlug}' đã tồn tại.`,
        });
      }
    }

    try {
      const saved = await this.meaningRepo.save({
        ...existing,
        name: dto.name !== undefined ? dto.name.trim() : existing.name,
        slug: nextSlug,
        description:
          dto.description !== undefined
            ? dto.description.trim()
            : existing.description,
        defaultQuote:
          dto.defaultQuote !== undefined
            ? dto.defaultQuote.trim() || null
            : existing.defaultQuote,
        isActive: dto.isActive ?? existing.isActive,
      });
      return {
        id: saved.id,
        name: saved.name,
        slug: saved.slug,
        description: saved.description,
        defaultQuote: saved.defaultQuote,
        isActive: saved.isActive,
      };
    } catch (error) {
      if (getPgConstraintCode(error) === '23505') {
        throw new ConflictException({
          errorCode: 'DUPLICATE_MEANING_SLUG',
          message: `Slug Ý nghĩa '${nextSlug}' đã tồn tại.`,
        });
      }
      throw error;
    }
  }

  async deleteMeaning(id: number): Promise<{ deleted: boolean; id: number }> {
    if (!isValidPgInt4Id(id)) {
      throw new NotFoundException({
        errorCode: 'MEANING_NOT_FOUND',
        message: `Không tìm thấy Ý nghĩa #${id}`,
      });
    }
    const existing = await this.meaningRepo.findOne({ where: { id } });
    if (!existing) {
      throw new NotFoundException({
        errorCode: 'MEANING_NOT_FOUND',
        message: `Không tìm thấy Ý nghĩa #${id}`,
      });
    }
    await this.meaningRepo.delete({ id });
    return { deleted: true, id };
  }
}
