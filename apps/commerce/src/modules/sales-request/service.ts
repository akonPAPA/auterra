// Use Medusa's generated persistence service so requests participate in its module lifecycle.
import { MedusaService } from '@medusajs/framework/utils';
import { SalesRequest } from './models/sales-request';
import { CatalogImport } from './models/catalog-import';
class SalesRequestService extends MedusaService({ SalesRequest, CatalogImport }) {}
export default SalesRequestService;
