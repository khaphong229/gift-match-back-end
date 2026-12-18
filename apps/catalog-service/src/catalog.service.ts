import { Injectable } from '@nestjs/common';
import { CatalogSeedService } from './database/seeds/catalog-seed.service';
import {
  AdminListProductsQueryDto,
  AffiliateStatsPeriod,
  AffiliateStatsResponse,
  CandidateProductsDto,
  CatalogMeaningSummary,
  CatalogProductItem,
  CatalogTagSummary,
  CreateDiscoveryCollectionDto,
  CreateGiftMeaningDto,
  CreateProductDto,
  CreateTagDto,
  DiscoveryCollectionSummary,
  DiscoveryHomeResponse,
  ImportProductsCsvDto,
  ListProductsQueryDto,
  RecordAffiliateClickDto,
  UpdateDiscoveryCollectionDto,
  UpdateGiftMeaningDto,
  UpdateProductDto,
  UpdateTagDto,
} from './dto/catalog.dto';
import { ProductStatus } from './entities/product.entity';
import { DiscoveryService } from './modules/discovery/discovery.service';
import { AffiliateClickClientContext } from './modules/products/dto/products.dto';
import { ProductsService } from './modules/products/products.service';
import { TaxonomyService } from './modules/taxonomy/taxonomy.service';

export {
  buildUniqueProductSlug,
  escapeLikePattern,
  parseCsvFilterParam,
  slugifyCatalogText,
} from './common/utils/catalog-text.util';
export {
  assertHttpsUrl,
  isValidPgInt4Id,
  parseProductPriceOrThrow,
} from './common/utils/catalog-validation.util';
export {
  MAX_CSV_IMPORT_ROWS,
  parseCsvRecords,
  sanitizeCsvText,
} from './common/utils/csv-parser.util';
export type {
  AffiliateClickClientContext,
  CandidateProductsInput,
} from './modules/products/dto/products.dto';
export { toCatalogProductItem } from './modules/products/products.mapper';

@Injectable()
export class CatalogService {
  constructor(
    private readonly productsService: ProductsService,
    private readonly taxonomyService: TaxonomyService,
    private readonly discoveryService: DiscoveryService,
    private readonly seedService: CatalogSeedService,
  ) {}

  seedCatalogIdempotently(): Promise<void> {
    return this.seedService.seedCatalogIdempotently();
  }

  listProducts(query: ListProductsQueryDto): Promise<CatalogProductItem[]> {
    return this.productsService.listProducts(query);
  }

  listTags(): Promise<CatalogTagSummary[]> {
    return this.taxonomyService.listTags();
  }

  listMeanings(): Promise<CatalogMeaningSummary[]> {
    return this.taxonomyService.listMeanings();
  }

  getProductById(id: number): Promise<CatalogProductItem> {
    return this.productsService.getProductById(id);
  }

  recordAffiliateClick(
    productId: number,
    dto: RecordAffiliateClickDto,
    context: AffiliateClickClientContext,
  ) {
    return this.productsService.recordAffiliateClick(productId, dto, context);
  }

  createProduct(dto: CreateProductDto): Promise<CatalogProductItem> {
    return this.productsService.createProduct(dto);
  }

  getAdminProductById(id: number): Promise<CatalogProductItem> {
    return this.productsService.getAdminProductById(id);
  }

  listAdminProducts(
    query?: AdminListProductsQueryDto,
  ): Promise<CatalogProductItem[]> {
    return this.productsService.listAdminProducts(query);
  }

  updateProduct(
    id: number,
    dto: UpdateProductDto,
  ): Promise<CatalogProductItem> {
    return this.productsService.updateProduct(id, dto);
  }

  updateProductStatus(
    id: number,
    status: ProductStatus,
  ): Promise<CatalogProductItem> {
    return this.productsService.updateProductStatus(id, status);
  }

  softDeleteProduct(id: number) {
    return this.productsService.softDeleteProduct(id);
  }

  importProductsFromCsv(dto: ImportProductsCsvDto) {
    return this.productsService.importProductsFromCsv(dto);
  }

  listAdminTags(): Promise<CatalogTagSummary[]> {
    return this.taxonomyService.listAdminTags();
  }

  createTag(dto: CreateTagDto): Promise<CatalogTagSummary> {
    return this.taxonomyService.createTag(dto);
  }

  updateTag(id: number, dto: UpdateTagDto): Promise<CatalogTagSummary> {
    return this.taxonomyService.updateTag(id, dto);
  }

  deleteTag(id: number) {
    return this.taxonomyService.deleteTag(id);
  }

  listAdminMeanings(): Promise<CatalogMeaningSummary[]> {
    return this.taxonomyService.listAdminMeanings();
  }

  createMeaning(dto: CreateGiftMeaningDto): Promise<CatalogMeaningSummary> {
    return this.taxonomyService.createMeaning(dto);
  }

  updateMeaning(
    id: number,
    dto: UpdateGiftMeaningDto,
  ): Promise<CatalogMeaningSummary> {
    return this.taxonomyService.updateMeaning(id, dto);
  }

  deleteMeaning(id: number) {
    return this.taxonomyService.deleteMeaning(id);
  }

  getDiscoveryHome(): Promise<DiscoveryHomeResponse> {
    return this.discoveryService.getDiscoveryHome();
  }

  listAdminDiscoveryCollections(): Promise<DiscoveryCollectionSummary[]> {
    return this.discoveryService.listAdminDiscoveryCollections();
  }

  createDiscoveryCollection(
    dto: CreateDiscoveryCollectionDto,
  ): Promise<DiscoveryCollectionSummary> {
    return this.discoveryService.createDiscoveryCollection(dto);
  }

  updateDiscoveryCollection(
    id: number,
    dto: UpdateDiscoveryCollectionDto,
  ): Promise<DiscoveryCollectionSummary> {
    return this.discoveryService.updateDiscoveryCollection(id, dto);
  }

  deleteDiscoveryCollection(id: number) {
    return this.discoveryService.deleteDiscoveryCollection(id);
  }

  getAffiliateStats(
    period?: AffiliateStatsPeriod,
  ): Promise<AffiliateStatsResponse> {
    return this.discoveryService.getAffiliateStats(period);
  }

  getCandidateProducts(input?: CandidateProductsDto) {
    return this.productsService.getCandidateProducts(input);
  }
}
