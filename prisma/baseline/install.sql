-- Clean install of the GP ERP database: the structure the migrations in prisma/migrations end in, without the
-- old-system data fixes they also carry. Only for a new, empty database, through `npm run db:install`
-- (scripts/install.ts), which also records those migrations as applied so `npm run db:deploy` adds only newer ones.
--
-- Made from `pg_dump --schema-only` of a database with every migration applied (matching schema.prisma). When a new
-- migration is added, this file is not changed: db:deploy applies the new migration on top of it.

SET check_function_bodies = false;

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;

--
-- PostgreSQL database dump
--

-- Dumped from database version 18.6
-- Dumped by pg_dump version 18.6

--
-- Name: public; Type: SCHEMA; Schema: -; Owner: -
--

--
-- Name: ApprovalDecision; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ApprovalDecision" AS ENUM (
    'approved',
    'rejected'
);

--
-- Name: CustomerType; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."CustomerType" AS ENUM (
    'B2B',
    'B2C'
);

--
-- Name: DeliveryNoteStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."DeliveryNoteStatus" AS ENUM (
    'draft',
    'issued',
    'cancelled'
);

--
-- Name: DiscountType; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."DiscountType" AS ENUM (
    'none',
    'percentage',
    'fixed'
);

--
-- Name: GoodsReceivedNoteStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."GoodsReceivedNoteStatus" AS ENUM (
    'partiallyCompleted',
    'finalizedWithoutSerials',
    'completed'
);

--
-- Name: InternalRequisitionStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."InternalRequisitionStatus" AS ENUM (
    'pending',
    'approved',
    'rejected',
    'cancelled',
    'cancelledAfterApproved'
);

--
-- Name: InvoicePaymentMethod; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."InvoicePaymentMethod" AS ENUM (
    'cash',
    'credit',
    'cheque',
    'bankTransfer'
);

--
-- Name: InvoiceStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."InvoiceStatus" AS ENUM (
    'draft',
    'paymentConfirmed',
    'creditConfirmed',
    'finalized',
    'cancelled',
    'cancelledAfterFinalized'
);

--
-- Name: PurchaseOrderStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."PurchaseOrderStatus" AS ENUM (
    'pending',
    'approved',
    'rejected',
    'completed',
    'cancelled',
    'cancelledAfterApproved'
);

--
-- Name: QuotationStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."QuotationStatus" AS ENUM (
    'active',
    'cancelled',
    'cancelledAfterCredit',
    'cancelledAfterPayment',
    'creditConfirmed',
    'paymentConfirmed',
    'invoiceCreated',
    'autoCancelled'
);

--
-- Name: RepairJobAction; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."RepairJobAction" AS ENUM (
    'received',
    'confirmed',
    'repairCreated',
    'repairCompleted',
    'repairReopened',
    'cancelled',
    'reopened',
    'invoiceCreated',
    'issued',
    'invoiceCancelled',
    'paymentConfirmed',
    'creditConfirmed',
    'confirmationUndone'
);

--
-- Name: RepairReceivedNoteStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."RepairReceivedNoteStatus" AS ENUM (
    'received',
    'repairConfirmed',
    'repairCreated',
    'repairCompleted',
    'issued',
    'cancelled'
);

--
-- Name: RepairStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."RepairStatus" AS ENUM (
    'inProgress',
    'completed',
    'issued',
    'cancelled'
);

--
-- Name: SalesDocumentType; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."SalesDocumentType" AS ENUM (
    'sales',
    'service',
    'warranty'
);

--
-- Name: SerialItemStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."SerialItemStatus" AS ENUM (
    'inStock',
    'sold',
    'removed',
    'usedForRepair',
    'inTransit',
    'replaced'
);

--
-- Name: StockMovementKind; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."StockMovementKind" AS ENUM (
    'received',
    'committed',
    'released',
    'issued',
    'returned',
    'adjusted',
    'imported',
    'reserved',
    'unreserved',
    'reservedForInvoice',
    'unreservedForInvoice',
    'sent',
    'transferReceived',
    'receivedForInvoice',
    'unissued'
);

--
-- Name: StockTransferStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."StockTransferStatus" AS ENUM (
    'pending',
    'approved',
    'rejected',
    'inTransit',
    'completed',
    'cancelled'
);

--
-- Name: TrackingType; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."TrackingType" AS ENUM (
    'quantity',
    'serial'
);

--
-- Name: TroubleshootAction; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."TroubleshootAction" AS ENUM (
    'created',
    'replacementConfirmed',
    'emailSent',
    'feeSet',
    'cancelled',
    'invoiceCreated',
    'paymentConfirmed',
    'creditConfirmed',
    'confirmationUndone',
    'invoiced',
    'issued',
    'invoiceCancelled'
);

--
-- Name: TroubleshootGridPhase; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."TroubleshootGridPhase" AS ENUM (
    'single',
    'three'
);

--
-- Name: TroubleshootGridSystem; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."TroubleshootGridSystem" AS ENUM (
    'TT',
    'TN',
    'IT'
);

--
-- Name: TroubleshootStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."TroubleshootStatus" AS ENUM (
    'inProgress',
    'replacementConfirmed',
    'emailSent',
    'invoiced',
    'issued',
    'cancelled'
);

--
-- Name: UserDropdownSource; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."UserDropdownSource" AS ENUM (
    'users',
    'roles'
);

--
-- Name: VatMethod; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."VatMethod" AS ENUM (
    'flat',
    'perProduct'
);

--
-- Name: WarrantyChoice; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."WarrantyChoice" AS ENUM (
    'rest',
    'full',
    'other',
    'none'
);

--
-- Name: invoice_item_revenue_guard(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.invoice_item_revenue_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW."subtotal" IS DISTINCT FROM OLD."subtotal" OR NEW."discountAmount" IS DISTINCT FROM OLD."discountAmount"
    OR NEW."taxAmount" IS DISTINCT FROM OLD."taxAmount" OR NEW."lineTotal" IS DISTINCT FROM OLD."lineTotal"
    OR NEW."isDeleted" IS DISTINCT FROM OLD."isDeleted" OR NEW."invoiceId" IS DISTINCT FROM OLD."invoiceId" THEN
    IF EXISTS (SELECT 1 FROM "Invoice" WHERE "id" = OLD."invoiceId" AND "status" IN ('finalized', 'cancelledAfterFinalized')) THEN
      RAISE EXCEPTION 'Invoice % is finalized: its lines'' amounts can''t change', OLD."invoiceId"
        USING ERRCODE = 'check_violation', CONSTRAINT = 'InvoiceItem_revenue_guard';
    END IF;
  END IF;
  RETURN NEW;
END $$;

--
-- Name: invoice_revenue_guard(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.invoice_revenue_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD."status" NOT IN ('finalized', 'cancelledAfterFinalized') THEN
    RETURN NEW;
  END IF;
  IF NEW."subtotal" IS DISTINCT FROM OLD."subtotal" OR NEW."discountTotal" IS DISTINCT FROM OLD."discountTotal"
    OR NEW."taxTotal" IS DISTINCT FROM OLD."taxTotal" OR NEW."grandTotal" IS DISTINCT FROM OLD."grandTotal"
    OR NEW."serviceCharge" IS DISTINCT FROM OLD."serviceCharge" OR NEW."serviceTaxRate" IS DISTINCT FROM OLD."serviceTaxRate"
    OR NEW."type" IS DISTINCT FROM OLD."type" OR NEW."branchId" IS DISTINCT FROM OLD."branchId"
    OR NEW."finalizedAt" IS DISTINCT FROM OLD."finalizedAt" OR NEW."isDeleted" IS DISTINCT FROM OLD."isDeleted" THEN
    RAISE EXCEPTION 'Invoice % is finalized: its amounts, type, branch, invoice date and deleted flag can''t change', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'Invoice_revenue_guard';
  END IF;
  IF NEW."status" IS DISTINCT FROM OLD."status"
    AND NOT (OLD."status" = 'finalized' AND NEW."status" = 'cancelledAfterFinalized') THEN
    RAISE EXCEPTION 'Invoice % is %: it can''t become %', OLD."id", OLD."status", NEW."status"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'Invoice_revenue_guard';
  END IF;
  IF OLD."status" = 'cancelledAfterFinalized' AND NEW."cancelledAt" IS DISTINCT FROM OLD."cancelledAt" THEN
    RAISE EXCEPTION 'Invoice % is cancelled: its cancellation day can''t change', OLD."id"
      USING ERRCODE = 'check_violation', CONSTRAINT = 'Invoice_revenue_guard';
  END IF;
  RETURN NEW;
END $$;

--
-- Name: next_accessory_id(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.next_accessory_id() RETURNS text
    LANGUAGE sql
    AS $$
  SELECT 'ACC' || lpad(n::text, greatest(4, length(n::text)), '0') FROM nextval('accessory_number_seq') AS n
$$;

--
-- Name: next_category_id(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.next_category_id() RETURNS text
    LANGUAGE sql
    AS $$
  SELECT 'CAT' || lpad(n::text, greatest(4, length(n::text)), '0') FROM nextval('category_number_seq') AS n
$$;

--
-- Name: next_customer_id(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.next_customer_id() RETURNS text
    LANGUAGE sql
    AS $$
  SELECT 'CUST' || lpad(n::text, greatest(6, length(n::text)), '0') FROM nextval('customer_number_seq') AS n
$$;

--
-- Name: next_document_number(text, date, integer, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.next_document_number(doc_type text, day date, branch_id integer, is_draft boolean) RETURNS text
    LANGUAGE sql
    AS $$
  SELECT doc_type || to_char(day, 'YYMON') || b."code" || lpad(n::text, greatest(6, length(n::text)), '0')
    || CASE WHEN is_draft THEN '-draft' ELSE '' END
  FROM "Branch" b,
    LATERAL next_sequence_value(doc_type || CASE WHEN is_draft THEN '.draft' ELSE '' END, to_char(day, 'YYMON'), b."code") AS n
  WHERE b."id" = branch_id
$$;

--
-- Name: next_permission_id(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.next_permission_id() RETURNS text
    LANGUAGE sql
    AS $$
  SELECT 'PMSN' || lpad(n::text, greatest(4, length(n::text)), '0') FROM nextval('permission_number_seq') AS n
$$;

--
-- Name: next_product_id(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.next_product_id() RETURNS text
    LANGUAGE sql
    AS $$
  SELECT 'PROD' || lpad(n::text, greatest(6, length(n::text)), '0') FROM nextval('product_number_seq') AS n
$$;

--
-- Name: next_role_id(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.next_role_id() RETURNS text
    LANGUAGE sql
    AS $$
  SELECT 'ROLE' || lpad(n::text, greatest(4, length(n::text)), '0') FROM nextval('role_number_seq') AS n
$$;

--
-- Name: next_sequence_value(text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.next_sequence_value(seq_code text, seq_period text, seq_branch text) RETURNS integer
    LANGUAGE sql
    AS $$
  INSERT INTO "NumberSequence" ("code", "period", "branch", "value")
  VALUES (seq_code, seq_period, seq_branch, 1)
  ON CONFLICT ("code", "period", "branch") DO UPDATE SET "value" = "NumberSequence"."value" + 1, "modifiedAt" = now()
  RETURNING "value"
$$;

--
-- Name: next_supplier_id(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.next_supplier_id() RETURNS text
    LANGUAGE sql
    AS $$
  SELECT 'SUP' || lpad(n::text, greatest(5, length(n::text)), '0') FROM nextval('supplier_number_seq') AS n
$$;

--
-- Name: next_user_id(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.next_user_id() RETURNS text
    LANGUAGE sql
    AS $$
  SELECT 'USER' || lpad(n::text, greatest(5, length(n::text)), '0') FROM nextval('user_number_seq') AS n
$$;

--
-- Name: notify_change(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.notify_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  PERFORM pg_notify('db_change', TG_TABLE_NAME);
  RETURN NULL;
END;
$$;

--
-- Name: notify_document_change(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.notify_document_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  PERFORM pg_notify(TG_ARGV[0], NEW."id"::text);
  RETURN NULL;
END;
$$;

--
-- Name: notify_goods_received_note_delivery_change(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.notify_goods_received_note_delivery_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  PERFORM pg_notify('goods_received_note_change', NEW."goodsReceivedNoteId"::text);
  RETURN NULL;
END;
$$;

--
-- Name: notify_invoice_change(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.notify_invoice_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  PERFORM pg_notify('invoice_change', NEW."id"::text);
  RETURN NULL;
END;
$$;

--
-- Name: notify_quotation_change(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.notify_quotation_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  PERFORM pg_notify('quotation_change', NEW."id"::text);
  RETURN NULL;
END;
$$;

--
-- Name: notify_stock_change(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.notify_stock_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  PERFORM pg_notify('stock_change', json_build_object(
    'id', NEW."id",
    'stockAvailable', NEW."stockAvailable",
    'stockCommitted', NEW."stockCommitted",
    'stockInTransit', NEW."stockInTransit",
    'stockOnHand', COALESCE(
      (SELECT json_agg(json_build_object('warehouseId', l."warehouseId", 'onHand', l."onHand", 'reserved', l."reserved")
                       ORDER BY l."warehouseId")
       FROM "StockLevel" l
       WHERE l."productId" = NEW."id" AND l."onHand" > 0),
      '[]'::json),
    'stockVersion', NEW."stockVersion"
  )::text);
  RETURN NULL;
END;
$$;

--
-- Name: notify_stock_transfer_part_change(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.notify_stock_transfer_part_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  PERFORM pg_notify('stock_transfer_change', NEW."stockTransferId"::text);
  RETURN NULL;
END;
$$;

--
-- Name: set_changed_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_changed_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW."changedAtMs" := (extract(epoch FROM clock_timestamp()) * 1000)::bigint;
  RETURN NEW;
END;
$$;

--
-- Name: set_stock_version(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_stock_version() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW."stockVersion" := nextval('stock_version_seq');
  RETURN NEW;
END;
$$;

--
-- Name: Accessory; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Accessory" (
    id text DEFAULT public.next_accessory_id() NOT NULL,
    name text NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    "productId" text,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL
);

--
-- Name: Approval; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Approval" (
    id integer NOT NULL,
    screen text NOT NULL,
    "documentId" integer NOT NULL,
    decision public."ApprovalDecision" NOT NULL,
    "isAutomatic" boolean DEFAULT false NOT NULL,
    reason text,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL,
    CONSTRAINT "Approval_automatic_check" CHECK (((NOT "isAutomatic") OR (decision = 'approved'::public."ApprovalDecision"))),
    CONSTRAINT "Approval_reason_check" CHECK (((decision <> 'rejected'::public."ApprovalDecision") OR (reason IS NOT NULL)))
);

--
-- Name: ApprovalRule; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ApprovalRule" (
    id text NOT NULL,
    "isRequired" boolean DEFAULT true NOT NULL,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL
);

--
-- Name: Approval_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."Approval_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: Approval_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."Approval_id_seq" OWNED BY public."Approval".id;

--
-- Name: Branch; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Branch" (
    id integer NOT NULL,
    code character(2) NOT NULL,
    name text NOT NULL,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL,
    CONSTRAINT "Branch_code_check" CHECK ((code ~ '^[0-9]{2}$'::text))
);

--
-- Name: Branch_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."Branch_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: Branch_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."Branch_id_seq" OWNED BY public."Branch".id;

--
-- Name: Category; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Category" (
    id text DEFAULT public.next_category_id() NOT NULL,
    name text NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false CONSTRAINT "Category_isActive_not_null" NOT NULL
);

--
-- Name: CostMovement; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."CostMovement" (
    id integer NOT NULL,
    "productId" text NOT NULL,
    "previousCost" numeric(14,2),
    cost numeric(14,2) NOT NULL,
    remarks text,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false CONSTRAINT "CostMovement_isActive_not_null" NOT NULL
);

--
-- Name: CostMovement_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."CostMovement_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: CostMovement_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."CostMovement_id_seq" OWNED BY public."CostMovement".id;

--
-- Name: Customer; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Customer" (
    id text DEFAULT public.next_customer_id() NOT NULL,
    code text NOT NULL,
    type public."CustomerType" NOT NULL,
    title text,
    name text NOT NULL,
    email text,
    phones text[] DEFAULT ARRAY[]::text[],
    "houseNumber" text,
    street text,
    city text,
    district text,
    province text,
    country character(3) NOT NULL,
    "contactPerson" text,
    "contactPhones" text[] DEFAULT ARRAY[]::text[],
    "vatNumber" text,
    "tinNumber" text,
    "pvNumber" text,
    "isCommissioned" boolean DEFAULT false NOT NULL,
    "isActive" boolean DEFAULT true NOT NULL,
    "isDormant" boolean DEFAULT false NOT NULL,
    "lastInvoiceDate" timestamp(3) with time zone,
    "totalInvoices" integer DEFAULT 0 NOT NULL,
    notes text,
    "salesPersonId" text,
    "seaRegistrationNumber" text,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP CONSTRAINT "Customer_createdAt_not_null1" NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false CONSTRAINT "Customer_isDeleted_not_null1" NOT NULL,
    "changedAtMs" bigint DEFAULT 0 CONSTRAINT "Customer_changedAt_not_null" NOT NULL
);

--
-- Name: DeliveryNote; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."DeliveryNote" (
    id integer NOT NULL,
    "deliveryNoteNumber" text NOT NULL,
    "invoiceId" integer NOT NULL,
    status public."DeliveryNoteStatus" DEFAULT 'draft'::public."DeliveryNoteStatus" NOT NULL,
    "itemVerifierId" text,
    "itemIssuerId" text,
    "issuedAt" timestamp(3) with time zone,
    "isImported" boolean DEFAULT false NOT NULL,
    "oldItemVerifierName" text,
    "oldItemIssuerName" text,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP CONSTRAINT "DeliveryNote_createdAt_not_null1" NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false CONSTRAINT "DeliveryNote_isDeleted_not_null1" NOT NULL,
    "branchId" integer NOT NULL,
    "warehouseId" integer,
    CONSTRAINT "DeliveryNote_issued_check" CHECK ((((status <> 'issued'::public."DeliveryNoteStatus") OR "isImported" OR (("itemVerifierId" IS NOT NULL) AND ("itemIssuerId" IS NOT NULL) AND ("issuedAt" IS NOT NULL))) AND ((status <> 'draft'::public."DeliveryNoteStatus") OR ("itemIssuerId" IS NULL)))),
    CONSTRAINT "DeliveryNote_issued_warehouse_check" CHECK ((("issuedAt" IS NULL) OR ("warehouseId" IS NOT NULL)))
);

--
-- Name: DeliveryNote_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."DeliveryNote_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: DeliveryNote_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."DeliveryNote_id_seq" OWNED BY public."DeliveryNote".id;

--
-- Name: GoodsReceivedNote; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."GoodsReceivedNote" (
    id integer NOT NULL,
    "grnNumber" text NOT NULL,
    "internalRequisitionId" integer NOT NULL,
    "supplierId" text NOT NULL,
    status public."GoodsReceivedNoteStatus" NOT NULL,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL,
    "branchId" integer NOT NULL
);

--
-- Name: GoodsReceivedNoteDelivery; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."GoodsReceivedNoteDelivery" (
    id integer NOT NULL,
    "goodsReceivedNoteId" integer NOT NULL,
    "deliveryNo" integer NOT NULL,
    "receivedDate" date NOT NULL,
    "supplierInvoiceNumber" text,
    remarks text,
    "isImported" boolean DEFAULT false NOT NULL,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP CONSTRAINT "GoodsReceivedNoteDelivery_createdAt_not_null1" NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false CONSTRAINT "GoodsReceivedNoteDelivery_isDeleted_not_null1" NOT NULL,
    "warehouseId" integer NOT NULL
);

--
-- Name: GoodsReceivedNoteDeliveryItem; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."GoodsReceivedNoteDeliveryItem" (
    id integer NOT NULL,
    "deliveryId" integer NOT NULL,
    "productId" text NOT NULL,
    quantity integer NOT NULL,
    remarks text,
    "goodsReceivedNoteItemId" integer NOT NULL,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP CONSTRAINT "GoodsReceivedNoteDeliveryItem_createdAt_not_null1" NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false CONSTRAINT "GoodsReceivedNoteDeliveryItem_isDeleted_not_null1" NOT NULL,
    CONSTRAINT "GoodsReceivedNoteDeliveryItem_quantity_check" CHECK ((quantity >= 1))
);

--
-- Name: GoodsReceivedNoteDeliveryItem_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."GoodsReceivedNoteDeliveryItem_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: GoodsReceivedNoteDeliveryItem_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."GoodsReceivedNoteDeliveryItem_id_seq" OWNED BY public."GoodsReceivedNoteDeliveryItem".id;

--
-- Name: GoodsReceivedNoteDelivery_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."GoodsReceivedNoteDelivery_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: GoodsReceivedNoteDelivery_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."GoodsReceivedNoteDelivery_id_seq" OWNED BY public."GoodsReceivedNoteDelivery".id;

--
-- Name: GoodsReceivedNoteItem; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."GoodsReceivedNoteItem" (
    id integer NOT NULL,
    "goodsReceivedNoteId" integer NOT NULL,
    "lineNo" integer NOT NULL,
    "productId" text NOT NULL,
    "orderedQuantity" integer NOT NULL,
    "receivedQuantity" integer DEFAULT 0 NOT NULL,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL,
    CONSTRAINT "GoodsReceivedNoteItem_quantity_check" CHECK ((("orderedQuantity" >= 1) AND ("receivedQuantity" >= 0)))
);

--
-- Name: GoodsReceivedNoteItem_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."GoodsReceivedNoteItem_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: GoodsReceivedNoteItem_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."GoodsReceivedNoteItem_id_seq" OWNED BY public."GoodsReceivedNoteItem".id;

--
-- Name: GoodsReceivedNote_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."GoodsReceivedNote_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: GoodsReceivedNote_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."GoodsReceivedNote_id_seq" OWNED BY public."GoodsReceivedNote".id;

--
-- Name: InternalRequisition; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."InternalRequisition" (
    id integer NOT NULL,
    "internalRequisitionNumber" text NOT NULL,
    "supplierId" text NOT NULL,
    status public."InternalRequisitionStatus" DEFAULT 'pending'::public."InternalRequisitionStatus" NOT NULL,
    "isInternational" boolean DEFAULT false NOT NULL,
    eta date,
    "cancelReason" text,
    "cancelledBy" text,
    "cancelledAt" timestamp(3) with time zone,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL,
    "branchId" integer NOT NULL,
    CONSTRAINT "InternalRequisition_cancel_check" CHECK (
CASE
    WHEN (status = ANY (ARRAY['cancelled'::public."InternalRequisitionStatus", 'cancelledAfterApproved'::public."InternalRequisitionStatus"])) THEN (("cancelReason" IS NOT NULL) AND ("cancelledAt" IS NOT NULL))
    ELSE (("cancelReason" IS NULL) AND ("cancelledBy" IS NULL) AND ("cancelledAt" IS NULL))
END)
);

--
-- Name: InternalRequisitionItem; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."InternalRequisitionItem" (
    id integer NOT NULL,
    "internalRequisitionId" integer NOT NULL,
    "lineNo" integer NOT NULL,
    "productId" text NOT NULL,
    quantity integer NOT NULL,
    "stockInHand" integer NOT NULL,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL,
    CONSTRAINT "InternalRequisitionItem_quantity_check" CHECK ((quantity >= 1))
);

--
-- Name: InternalRequisitionItem_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."InternalRequisitionItem_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: InternalRequisitionItem_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."InternalRequisitionItem_id_seq" OWNED BY public."InternalRequisitionItem".id;

--
-- Name: InternalRequisition_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."InternalRequisition_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: InternalRequisition_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."InternalRequisition_id_seq" OWNED BY public."InternalRequisition".id;

--
-- Name: Invoice; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Invoice" (
    id integer NOT NULL,
    "draftNumber" text NOT NULL,
    "invoiceNumber" text,
    status public."InvoiceStatus" DEFAULT 'draft'::public."InvoiceStatus" NOT NULL,
    "quotationId" integer,
    "quotationStatusBefore" public."QuotationStatus",
    "customerId" text NOT NULL,
    "salesManagerId" text NOT NULL,
    type public."SalesDocumentType" DEFAULT 'sales'::public."SalesDocumentType" NOT NULL,
    "repairReceiveNoteId" text,
    "troubleshootId" text,
    "oldInvoiceNumber" text,
    "oldSerialNumber" text,
    "productModel" text,
    "deliveryLocation" text,
    "paymentMethod" public."InvoicePaymentMethod",
    "paymentDetails" text,
    "dueDate" date NOT NULL,
    "serviceCharge" numeric(14,2),
    "serviceTaxRate" numeric(5,2),
    subtotal numeric(14,2) DEFAULT 0 NOT NULL,
    "discountTotal" numeric(14,2) DEFAULT 0 NOT NULL,
    "taxTotal" numeric(14,2) DEFAULT 0 NOT NULL,
    "grandTotal" numeric(14,2) DEFAULT 0 NOT NULL,
    notes text,
    "finalizedBy" text,
    "finalizedAt" timestamp(3) with time zone,
    "cancelledBy" text,
    "cancelledAt" timestamp(3) with time zone,
    "oldInvoiceId" integer,
    "oldSerialItemId" integer,
    "isImported" boolean DEFAULT false NOT NULL,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL,
    "salesOrderId" integer,
    "branchId" integer NOT NULL,
    "repairId" integer,
    "confirmedAt" timestamp(3) with time zone,
    "confirmedBy" text,
    "warrantyClaimId" integer,
    "vatMethod" public."VatMethod" DEFAULT 'flat'::public."VatMethod" NOT NULL,
    "calculationVersion" integer DEFAULT 1 NOT NULL,
    CONSTRAINT "Invoice_calculationVersion_check" CHECK (("calculationVersion" = ANY (ARRAY[1, 2]))),
    CONSTRAINT "Invoice_confirmation_check" CHECK ((((status <> ALL (ARRAY['paymentConfirmed'::public."InvoiceStatus", 'creditConfirmed'::public."InvoiceStatus"])) OR ((("repairId" IS NOT NULL) OR ("warrantyClaimId" IS NOT NULL)) AND ("confirmedBy" IS NOT NULL) AND ("confirmedAt" IS NOT NULL))) AND ((status <> 'creditConfirmed'::public."InvoiceStatus") OR ("paymentMethod" = 'credit'::public."InvoicePaymentMethod")) AND ((status <> 'paymentConfirmed'::public."InvoiceStatus") OR ("paymentMethod" <> 'credit'::public."InvoicePaymentMethod")) AND (("repairId" IS NULL) OR (status <> ALL (ARRAY['finalized'::public."InvoiceStatus", 'cancelledAfterFinalized'::public."InvoiceStatus"])) OR ("confirmedBy" IS NOT NULL)) AND (("warrantyClaimId" IS NULL) OR ("grandTotal" = (0)::numeric) OR (status <> ALL (ARRAY['finalized'::public."InvoiceStatus", 'cancelledAfterFinalized'::public."InvoiceStatus"])) OR ("confirmedBy" IS NOT NULL)))),
    CONSTRAINT "Invoice_number_check" CHECK ((((status <> ALL (ARRAY['draft'::public."InvoiceStatus", 'cancelled'::public."InvoiceStatus"])) OR ("invoiceNumber" IS NULL)) AND ((status <> ALL (ARRAY['finalized'::public."InvoiceStatus", 'cancelledAfterFinalized'::public."InvoiceStatus"])) OR ("invoiceNumber" IS NOT NULL)))),
    CONSTRAINT "Invoice_payment_details_check" CHECK ((("paymentDetails" IS NULL) OR ("paymentMethod" = ANY (ARRAY['cheque'::public."InvoicePaymentMethod", 'bankTransfer'::public."InvoicePaymentMethod"])))),
    CONSTRAINT "Invoice_repair_check" CHECK ((("repairId" IS NULL) OR ((type = 'service'::public."SalesDocumentType") AND ("serviceCharge" IS NOT NULL) AND ("quotationId" IS NULL) AND ("salesOrderId" IS NULL)))),
    CONSTRAINT "Invoice_revenue_dates_check" CHECK ((((status <> 'finalized'::public."InvoiceStatus") OR ("finalizedAt" IS NOT NULL)) AND ((status <> 'cancelledAfterFinalized'::public."InvoiceStatus") OR (("finalizedAt" IS NOT NULL) AND ("cancelledAt" IS NOT NULL) AND ("cancelledAt" >= "finalizedAt"))))),
    CONSTRAINT "Invoice_sales_only_check" CHECK (((type = 'sales'::public."SalesDocumentType") OR ("repairId" IS NOT NULL) OR ("warrantyClaimId" IS NOT NULL) OR "isImported")),
    CONSTRAINT "Invoice_sales_order_check" CHECK (((type <> 'sales'::public."SalesDocumentType") OR ("salesOrderId" IS NOT NULL))),
    CONSTRAINT "Invoice_service_charge_check" CHECK (((type = 'service'::public."SalesDocumentType") OR ("warrantyClaimId" IS NOT NULL) OR (("serviceCharge" IS NULL) AND ("serviceTaxRate" IS NULL)))),
    CONSTRAINT "Invoice_type_fields_check" CHECK ((((type = 'service'::public."SalesDocumentType") OR ("repairReceiveNoteId" IS NULL)) AND ((type = 'warranty'::public."SalesDocumentType") OR (("troubleshootId" IS NULL) AND ("productModel" IS NULL))) AND ((type = ANY (ARRAY['service'::public."SalesDocumentType", 'warranty'::public."SalesDocumentType"])) OR (("oldInvoiceId" IS NULL) AND ("oldInvoiceNumber" IS NULL) AND ("oldSerialItemId" IS NULL) AND ("oldSerialNumber" IS NULL))) AND (("oldInvoiceId" IS NULL) OR ("oldInvoiceNumber" IS NOT NULL)) AND (("oldSerialItemId" IS NULL) OR ("oldSerialNumber" IS NOT NULL)))),
    CONSTRAINT "Invoice_warranty_claim_check" CHECK ((("warrantyClaimId" IS NULL) OR ((type = 'warranty'::public."SalesDocumentType") AND ("quotationId" IS NULL) AND ("salesOrderId" IS NULL) AND ("repairId" IS NULL) AND ("troubleshootId" IS NULL) AND (("serviceCharge" IS NULL) = ("serviceTaxRate" IS NULL)) AND (("serviceCharge" IS NULL) OR ("serviceCharge" > (0)::numeric)))))
);

--
-- Name: InvoiceItem; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."InvoiceItem" (
    id integer NOT NULL,
    "invoiceId" integer NOT NULL,
    "lineNo" integer NOT NULL,
    "productId" text NOT NULL,
    description text NOT NULL,
    quantity integer NOT NULL,
    "unitPrice" numeric(14,2) NOT NULL,
    "unitCost" numeric(14,2) NOT NULL,
    "discountType" public."DiscountType" DEFAULT 'none'::public."DiscountType" NOT NULL,
    "discountValue" numeric(14,2) DEFAULT 0 NOT NULL,
    "taxRate" numeric(5,2) DEFAULT 0 NOT NULL,
    subtotal numeric(14,2) NOT NULL,
    "discountAmount" numeric(14,2) NOT NULL,
    "taxAmount" numeric(14,2) NOT NULL,
    "lineTotal" numeric(14,2) NOT NULL,
    "warrantyEndsAt" date,
    "warrantyMonths" integer NOT NULL,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP CONSTRAINT "InvoiceItem_createdAt_not_null1" NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false CONSTRAINT "InvoiceItem_isDeleted_not_null1" NOT NULL,
    "warrantyChoice" public."WarrantyChoice",
    "warrantyReason" text,
    "trackingType" public."TrackingType" NOT NULL,
    CONSTRAINT "InvoiceItem_warranty_choice_check" CHECK (
CASE
    WHEN ("warrantyChoice" IS NULL) THEN ("warrantyReason" IS NULL)
    WHEN ("warrantyChoice" = ANY (ARRAY['other'::public."WarrantyChoice", 'none'::public."WarrantyChoice"])) THEN (("warrantyReason" IS NOT NULL) AND (btrim("warrantyReason") <> ''::text) AND (("warrantyChoice" = 'other'::public."WarrantyChoice") = ("warrantyMonths" > 0)))
    WHEN ("warrantyChoice" = 'rest'::public."WarrantyChoice") THEN (("warrantyReason" IS NULL) AND ("warrantyMonths" = 0))
    ELSE (("warrantyReason" IS NULL) AND ("warrantyMonths" > 0))
END)
);

--
-- Name: InvoiceItem_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."InvoiceItem_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: InvoiceItem_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."InvoiceItem_id_seq" OWNED BY public."InvoiceItem".id;

--
-- Name: InvoiceSerialItem; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."InvoiceSerialItem" (
    id integer NOT NULL,
    "invoiceId" integer NOT NULL,
    "productId" text NOT NULL,
    "serialItemId" integer NOT NULL,
    "releasedAt" timestamp(3) with time zone,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL
);

--
-- Name: InvoiceSerialItem_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."InvoiceSerialItem_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: InvoiceSerialItem_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."InvoiceSerialItem_id_seq" OWNED BY public."InvoiceSerialItem".id;

--
-- Name: Invoice_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."Invoice_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: Invoice_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."Invoice_id_seq" OWNED BY public."Invoice".id;

--
-- Name: NumberSequence; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."NumberSequence" (
    code text CONSTRAINT "InvoiceNumberCounter_kind_not_null" NOT NULL,
    period text CONSTRAINT "InvoiceNumberCounter_period_not_null" NOT NULL,
    value integer CONSTRAINT "InvoiceNumberCounter_value_not_null" NOT NULL,
    branch text CONSTRAINT "InvoiceNumberCounter_branch_not_null" NOT NULL,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL
);

--
-- Name: Permission; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Permission" (
    id text DEFAULT public.next_permission_id() NOT NULL,
    "screenCode" text NOT NULL,
    "permissionCode" text NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false CONSTRAINT "Permission_isActive_not_null" NOT NULL
);

--
-- Name: PriceMovement; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."PriceMovement" (
    id integer NOT NULL,
    "productId" text NOT NULL,
    "previousPrice" numeric(14,2),
    price numeric(14,2) NOT NULL,
    remarks text,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false CONSTRAINT "PriceMovement_isActive_not_null" NOT NULL
);

--
-- Name: PriceMovement_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."PriceMovement_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: PriceMovement_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."PriceMovement_id_seq" OWNED BY public."PriceMovement".id;

--
-- Name: Product; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Product" (
    id text DEFAULT public.next_product_id() NOT NULL,
    sku text NOT NULL,
    title text NOT NULL,
    description text,
    "categoryId" text NOT NULL,
    manufacturer text,
    "countryOfOrigin" text,
    "imageUrl" text,
    "documentUrl" text,
    slug text,
    "warrantyMonths" integer NOT NULL,
    price numeric(14,2) DEFAULT 0 NOT NULL,
    cost numeric(14,2) DEFAULT 0 NOT NULL,
    "stockAvailable" integer DEFAULT 0 CONSTRAINT "Product_stockInHand_not_null" NOT NULL,
    "additionalInfo" text,
    "trackingType" public."TrackingType" NOT NULL,
    "stockVersion" bigint DEFAULT 0 NOT NULL,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP CONSTRAINT "Product_createdAt_not_null1" NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL,
    "changedAtMs" bigint DEFAULT 0 CONSTRAINT "Product_changedAt_not_null" NOT NULL,
    "stockCommitted" integer DEFAULT 0 NOT NULL,
    "stockInTransit" integer DEFAULT 0 NOT NULL,
    "vatRate" numeric(5,2),
    CONSTRAINT "Product_stock_check" CHECK ((("stockAvailable" >= 0) AND ("stockCommitted" >= 0) AND ("stockInTransit" >= 0))),
    CONSTRAINT "Product_vatRate_check" CHECK ((("vatRate" IS NULL) OR (("vatRate" >= (0)::numeric) AND ("vatRate" <= (100)::numeric))))
);

--
-- Name: ProductAccessory; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ProductAccessory" (
    id integer NOT NULL,
    "productId" text NOT NULL,
    "accessoryId" text NOT NULL,
    quantity integer NOT NULL,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL,
    CONSTRAINT "ProductAccessory_quantity_check" CHECK ((quantity >= 1))
);

--
-- Name: ProductAccessory_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."ProductAccessory_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: ProductAccessory_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."ProductAccessory_id_seq" OWNED BY public."ProductAccessory".id;

--
-- Name: PurchaseOrder; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."PurchaseOrder" (
    id integer NOT NULL,
    "purchaseOrderNumber" text NOT NULL,
    "internalRequisitionId" integer NOT NULL,
    "supplierId" text NOT NULL,
    "purchaseOrderDate" date NOT NULL,
    status public."PurchaseOrderStatus" DEFAULT 'pending'::public."PurchaseOrderStatus" NOT NULL,
    comments text,
    remarks text,
    subtotal numeric(14,2) DEFAULT 0 NOT NULL,
    "discountTotal" numeric(14,2) DEFAULT 0 NOT NULL,
    "taxTotal" numeric(14,2) DEFAULT 0 NOT NULL,
    "grandTotal" numeric(14,2) DEFAULT 0 NOT NULL,
    "cancelReason" text,
    "cancelledBy" text,
    "cancelledAt" timestamp(3) with time zone,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL,
    "branchId" integer NOT NULL,
    CONSTRAINT "PurchaseOrder_cancel_check" CHECK (
CASE
    WHEN (status = ANY (ARRAY['cancelled'::public."PurchaseOrderStatus", 'cancelledAfterApproved'::public."PurchaseOrderStatus"])) THEN (("cancelReason" IS NOT NULL) AND ("cancelledAt" IS NOT NULL))
    ELSE (("cancelReason" IS NULL) AND ("cancelledBy" IS NULL) AND ("cancelledAt" IS NULL))
END)
);

--
-- Name: PurchaseOrderItem; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."PurchaseOrderItem" (
    id integer NOT NULL,
    "purchaseOrderId" integer NOT NULL,
    "lineNo" integer NOT NULL,
    "productId" text NOT NULL,
    quantity integer NOT NULL,
    "unitPrice" numeric(14,2) NOT NULL,
    "discountType" public."DiscountType" DEFAULT 'none'::public."DiscountType" NOT NULL,
    "discountValue" numeric(14,2) DEFAULT 0 NOT NULL,
    "taxRate" numeric(5,2) DEFAULT 0 NOT NULL,
    subtotal numeric(14,2) NOT NULL,
    "discountAmount" numeric(14,2) NOT NULL,
    "taxAmount" numeric(14,2) NOT NULL,
    "lineTotal" numeric(14,2) NOT NULL,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL,
    CONSTRAINT "PurchaseOrderItem_amounts_check" CHECK (((quantity >= 1) AND ("unitPrice" > (0)::numeric) AND ("discountValue" >= (0)::numeric) AND (("taxRate" >= (0)::numeric) AND ("taxRate" <= (100)::numeric)) AND (("discountType" <> 'none'::public."DiscountType") OR ("discountValue" = (0)::numeric)) AND (("discountType" <> 'percentage'::public."DiscountType") OR ("discountValue" <= (100)::numeric))))
);

--
-- Name: PurchaseOrderItem_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."PurchaseOrderItem_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: PurchaseOrderItem_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."PurchaseOrderItem_id_seq" OWNED BY public."PurchaseOrderItem".id;

--
-- Name: PurchaseOrder_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."PurchaseOrder_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: PurchaseOrder_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."PurchaseOrder_id_seq" OWNED BY public."PurchaseOrder".id;

--
-- Name: Quotation; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Quotation" (
    id integer CONSTRAINT "SaleQuotation_id_not_null" NOT NULL,
    "customerId" text CONSTRAINT "SaleQuotation_customerId_not_null" NOT NULL,
    "salesManagerId" text CONSTRAINT "SaleQuotation_salesManagerId_not_null" NOT NULL,
    "quotationDate" date CONSTRAINT "SaleQuotation_quotationDate_not_null" NOT NULL,
    "validUntil" date,
    status public."QuotationStatus" DEFAULT 'active'::public."QuotationStatus" CONSTRAINT "SaleQuotation_status_not_null" NOT NULL,
    subtotal numeric(14,2) DEFAULT 0 CONSTRAINT "SaleQuotation_subtotal_not_null" NOT NULL,
    "discountTotal" numeric(14,2) DEFAULT 0 CONSTRAINT "SaleQuotation_discountTotal_not_null" NOT NULL,
    "taxTotal" numeric(14,2) DEFAULT 0 CONSTRAINT "SaleQuotation_taxTotal_not_null" NOT NULL,
    "grandTotal" numeric(14,2) DEFAULT 0 CONSTRAINT "SaleQuotation_grandTotal_not_null" NOT NULL,
    notes text,
    terms text,
    "deliveryLocation" text,
    "quotationNumber" text NOT NULL,
    "isPreOrdered" boolean DEFAULT false NOT NULL,
    "confirmedById" text,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL,
    "salesOrderId" integer NOT NULL,
    "branchId" integer NOT NULL,
    "vatMethod" public."VatMethod" DEFAULT 'flat'::public."VatMethod" NOT NULL,
    "calculationVersion" integer DEFAULT 1 NOT NULL,
    CONSTRAINT "Quotation_calculationVersion_check" CHECK (("calculationVersion" = ANY (ARRAY[1, 2])))
);

--
-- Name: QuotationItem; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."QuotationItem" (
    id integer CONSTRAINT "SaleQuotationItem_id_not_null" NOT NULL,
    "quotationId" integer CONSTRAINT "SaleQuotationItem_quotationId_not_null" NOT NULL,
    "lineNo" integer CONSTRAINT "SaleQuotationItem_lineNo_not_null" NOT NULL,
    "productId" text CONSTRAINT "SaleQuotationItem_productId_not_null" NOT NULL,
    description text CONSTRAINT "SaleQuotationItem_description_not_null" NOT NULL,
    quantity integer CONSTRAINT "SaleQuotationItem_quantity_not_null" NOT NULL,
    "unitPrice" numeric(14,2) CONSTRAINT "SaleQuotationItem_unitPrice_not_null" NOT NULL,
    "unitCost" numeric(14,2) CONSTRAINT "SaleQuotationItem_unitCost_not_null" NOT NULL,
    "discountType" public."DiscountType" DEFAULT 'none'::public."DiscountType" CONSTRAINT "SaleQuotationItem_discountType_not_null" NOT NULL,
    "discountValue" numeric(14,2) DEFAULT 0 CONSTRAINT "SaleQuotationItem_discountValue_not_null" NOT NULL,
    "taxRate" numeric(5,2) DEFAULT 0 CONSTRAINT "SaleQuotationItem_taxRate_not_null" NOT NULL,
    subtotal numeric(14,2) CONSTRAINT "SaleQuotationItem_subtotal_not_null" NOT NULL,
    "discountAmount" numeric(14,2) CONSTRAINT "SaleQuotationItem_discountAmount_not_null" NOT NULL,
    "taxAmount" numeric(14,2) CONSTRAINT "SaleQuotationItem_taxAmount_not_null" NOT NULL,
    "lineTotal" numeric(14,2) CONSTRAINT "SaleQuotationItem_lineTotal_not_null" NOT NULL,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP CONSTRAINT "SaleQuotationItem_createdAt_not_null" NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false CONSTRAINT "SaleQuotationItem_isDeleted_not_null" NOT NULL,
    "listPrice" numeric(14,2)
);

--
-- Name: QuotationItem_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."QuotationItem_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: QuotationItem_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."QuotationItem_id_seq" OWNED BY public."QuotationItem".id;

--
-- Name: Quotation_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."Quotation_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: Quotation_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."Quotation_id_seq" OWNED BY public."Quotation".id;

--
-- Name: Repair; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Repair" (
    id integer NOT NULL,
    "repairNumber" text NOT NULL,
    "repairReceivedNoteId" integer NOT NULL,
    "reportDate" date NOT NULL,
    "technicianId" text NOT NULL,
    "errorDescription" text,
    "repairTypes" text[] DEFAULT ARRAY[]::text[],
    "serviceCharge" numeric(14,2),
    status public."RepairStatus" DEFAULT 'inProgress'::public."RepairStatus" NOT NULL,
    "completedBy" text,
    "completedAt" timestamp(3) with time zone,
    "branchId" integer NOT NULL,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL,
    CONSTRAINT "Repair_complete_check" CHECK (
CASE
    WHEN (status = ANY (ARRAY['completed'::public."RepairStatus", 'issued'::public."RepairStatus"])) THEN (("completedAt" IS NOT NULL) AND ("serviceCharge" IS NOT NULL))
    ELSE (("completedBy" IS NULL) AND ("completedAt" IS NULL))
END),
    CONSTRAINT "Repair_service_charge_check" CHECK ((("serviceCharge" IS NULL) OR ("serviceCharge" >= (0)::numeric)))
);

--
-- Name: RepairJobEvent; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."RepairJobEvent" (
    id integer NOT NULL,
    "repairReceivedNoteId" integer NOT NULL,
    "repairId" integer,
    action public."RepairJobAction" NOT NULL,
    "fromStatus" public."RepairReceivedNoteStatus",
    "toStatus" public."RepairReceivedNoteStatus" NOT NULL,
    reason text,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL,
    CONSTRAINT "RepairJobEvent_reason_check" CHECK (((action <> ALL (ARRAY['repairReopened'::public."RepairJobAction", 'cancelled'::public."RepairJobAction", 'reopened'::public."RepairJobAction", 'invoiceCancelled'::public."RepairJobAction"])) OR ((reason IS NOT NULL) AND (btrim(reason) <> ''::text))))
);

--
-- Name: RepairJobEvent_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."RepairJobEvent_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: RepairJobEvent_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."RepairJobEvent_id_seq" OWNED BY public."RepairJobEvent".id;

--
-- Name: RepairPart; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."RepairPart" (
    id integer NOT NULL,
    "repairId" integer NOT NULL,
    "lineNo" integer NOT NULL,
    "productId" text NOT NULL,
    "warehouseId" integer NOT NULL,
    quantity integer NOT NULL,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL,
    "trackingType" public."TrackingType" NOT NULL,
    CONSTRAINT "RepairPart_quantity_check" CHECK ((quantity > 0))
);

--
-- Name: RepairPart_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."RepairPart_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: RepairPart_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."RepairPart_id_seq" OWNED BY public."RepairPart".id;

--
-- Name: RepairReceivedNote; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."RepairReceivedNote" (
    id integer NOT NULL,
    "repairReceivedNoteNumber" text NOT NULL,
    "isNonGp" boolean DEFAULT false NOT NULL,
    "customerId" text,
    "customerName" text,
    "customerPhone" text,
    "customerAddress" text,
    "customerEmail" text,
    "receivedAt" timestamp(3) with time zone NOT NULL,
    "oldInvoiceId" integer,
    "oldInvoiceNumber" text,
    "receivedById" text NOT NULL,
    "initialObservations" text,
    status public."RepairReceivedNoteStatus" DEFAULT 'received'::public."RepairReceivedNoteStatus" NOT NULL,
    "confirmedBy" text,
    "confirmedAt" timestamp(3) with time zone,
    "cancelReason" text,
    "cancelledBy" text,
    "cancelledAt" timestamp(3) with time zone,
    "branchId" integer NOT NULL,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL,
    "requesterAddress" text,
    "requesterName" text,
    "requesterNote" text,
    "requesterPhone" text,
    CONSTRAINT "RepairReceivedNote_cancel_check" CHECK (
CASE
    WHEN (status = 'cancelled'::public."RepairReceivedNoteStatus") THEN (("cancelReason" IS NOT NULL) AND ("cancelledAt" IS NOT NULL))
    ELSE (("cancelReason" IS NULL) AND ("cancelledBy" IS NULL) AND ("cancelledAt" IS NULL))
END),
    CONSTRAINT "RepairReceivedNote_confirm_check" CHECK ((((status <> 'received'::public."RepairReceivedNoteStatus") OR (("confirmedBy" IS NULL) AND ("confirmedAt" IS NULL))) AND ((status <> 'repairConfirmed'::public."RepairReceivedNoteStatus") OR ("confirmedAt" IS NOT NULL)))),
    CONSTRAINT "RepairReceivedNote_customer_check" CHECK (
CASE
    WHEN "isNonGp" THEN (("customerId" IS NULL) AND ("customerName" IS NOT NULL) AND ("customerPhone" IS NOT NULL))
    ELSE (("customerId" IS NOT NULL) AND ("customerName" IS NULL) AND ("customerPhone" IS NULL) AND ("customerAddress" IS NULL) AND ("customerEmail" IS NULL))
END),
    CONSTRAINT "RepairReceivedNote_old_invoice_check" CHECK ((("oldInvoiceId" IS NULL) OR ("oldInvoiceNumber" IS NOT NULL))),
    CONSTRAINT "RepairReceivedNote_requester_check" CHECK (
CASE
    WHEN ("requesterName" IS NULL) THEN (("requesterPhone" IS NULL) AND ("requesterAddress" IS NULL) AND ("requesterNote" IS NULL))
    ELSE ((btrim("requesterName") <> ''::text) AND (NOT "isNonGp"))
END)
);

--
-- Name: RepairReceivedNoteItem; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."RepairReceivedNoteItem" (
    id integer NOT NULL,
    "repairReceivedNoteId" integer NOT NULL,
    "lineNo" integer NOT NULL,
    "productId" text,
    model text NOT NULL,
    category text,
    "serialItemId" integer,
    "serialNumber" text,
    "accessoriesReceived" text,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL,
    CONSTRAINT "RepairReceivedNoteItem_text_check" CHECK (((btrim(model) <> ''::text) AND (("serialItemId" IS NULL) OR ("serialNumber" IS NOT NULL))))
);

--
-- Name: RepairReceivedNoteItem_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."RepairReceivedNoteItem_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: RepairReceivedNoteItem_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."RepairReceivedNoteItem_id_seq" OWNED BY public."RepairReceivedNoteItem".id;

--
-- Name: RepairReceivedNote_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."RepairReceivedNote_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: RepairReceivedNote_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."RepairReceivedNote_id_seq" OWNED BY public."RepairReceivedNote".id;

--
-- Name: RepairSerialItem; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."RepairSerialItem" (
    id integer NOT NULL,
    "repairId" integer NOT NULL,
    "productId" text NOT NULL,
    "serialItemId" integer NOT NULL,
    "releasedAt" timestamp(3) with time zone,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL
);

--
-- Name: RepairSerialItem_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."RepairSerialItem_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: RepairSerialItem_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."RepairSerialItem_id_seq" OWNED BY public."RepairSerialItem".id;

--
-- Name: Repair_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."Repair_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: Repair_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."Repair_id_seq" OWNED BY public."Repair".id;

--
-- Name: Role; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Role" (
    id text DEFAULT public.next_role_id() NOT NULL,
    name text NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    "isSystem" boolean DEFAULT false NOT NULL,
    "parentRoleId" text,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP CONSTRAINT "Role_createdAt_not_null1" NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL,
    CONSTRAINT "Role_parent_check" CHECK (("isSystem" = ("parentRoleId" IS NULL)))
);

--
-- Name: RolePermission; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."RolePermission" (
    "roleId" text NOT NULL,
    "permissionId" text NOT NULL
);

--
-- Name: SalesOrder; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."SalesOrder" (
    id integer NOT NULL,
    "orderNumber" text NOT NULL,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL,
    "branchId" integer NOT NULL
);

--
-- Name: SalesOrder_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."SalesOrder_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: SalesOrder_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."SalesOrder_id_seq" OWNED BY public."SalesOrder".id;

--
-- Name: SerialItem; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."SerialItem" (
    id integer NOT NULL,
    "productId" text NOT NULL,
    "serialNumber" text NOT NULL,
    "palletNumber" text,
    status public."SerialItemStatus" DEFAULT 'inStock'::public."SerialItemStatus" NOT NULL,
    "goodsReceivedNoteDeliveryId" integer,
    "invoiceId" integer,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL,
    "warehouseId" integer,
    CONSTRAINT "SerialItem_invoice_check" CHECK ((((status <> 'sold'::public."SerialItemStatus") OR ("invoiceId" IS NOT NULL)) AND (("invoiceId" IS NULL) OR (status <> ALL (ARRAY['inStock'::public."SerialItemStatus", 'usedForRepair'::public."SerialItemStatus", 'removed'::public."SerialItemStatus"]))))),
    CONSTRAINT "SerialItem_serialNumber_check" CHECK ((btrim("serialNumber") <> ''::text))
);

--
-- Name: SerialItemAccessory; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."SerialItemAccessory" (
    id integer NOT NULL,
    "serialItemId" integer NOT NULL,
    "accessoryId" text NOT NULL,
    "serialNumber" text NOT NULL,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL,
    CONSTRAINT "SerialItemAccessory_serialNumber_check" CHECK ((btrim("serialNumber") <> ''::text))
);

--
-- Name: SerialItemAccessory_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."SerialItemAccessory_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: SerialItemAccessory_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."SerialItemAccessory_id_seq" OWNED BY public."SerialItemAccessory".id;

--
-- Name: SerialItemMovement; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."SerialItemMovement" (
    id integer NOT NULL,
    "serialItemId" integer NOT NULL,
    "fromStatus" public."SerialItemStatus",
    "toStatus" public."SerialItemStatus" NOT NULL,
    "goodsReceivedNoteDeliveryId" integer,
    "invoiceId" integer,
    remarks text,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL,
    "stockTransferId" integer
);

--
-- Name: SerialItemMovement_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."SerialItemMovement_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: SerialItemMovement_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."SerialItemMovement_id_seq" OWNED BY public."SerialItemMovement".id;

--
-- Name: SerialItem_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."SerialItem_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: SerialItem_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."SerialItem_id_seq" OWNED BY public."SerialItem".id;

--
-- Name: Session; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Session" (
    id text NOT NULL,
    "userId" text NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "expiresAt" timestamp(3) with time zone NOT NULL
);

--
-- Name: Setting; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Setting" (
    id integer DEFAULT 1 NOT NULL,
    currency character(3) NOT NULL,
    country character(3) NOT NULL,
    timezone text NOT NULL,
    "vatRate" numeric(5,2) DEFAULT 18 NOT NULL,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP CONSTRAINT "Setting_createdAt_not_null1" NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL,
    "afterSalesEmailCc" text[] DEFAULT ARRAY[]::text[],
    "vatMethod" public."VatMethod" DEFAULT 'flat'::public."VatMethod" NOT NULL
);

--
-- Name: StockLevel; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."StockLevel" (
    "productId" text NOT NULL,
    "warehouseId" integer NOT NULL,
    "onHand" integer DEFAULT 0 NOT NULL,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL,
    reserved integer DEFAULT 0 NOT NULL,
    CONSTRAINT "StockLevel_onHand_check" CHECK (("onHand" >= 0)),
    CONSTRAINT "StockLevel_reserved_check" CHECK (((reserved >= 0) AND (reserved <= "onHand")))
);

--
-- Name: StockMovement; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."StockMovement" (
    id integer NOT NULL,
    "productId" text NOT NULL,
    quantity integer NOT NULL,
    "balanceAfter" integer NOT NULL,
    reference text,
    remarks text,
    "invoiceId" integer,
    "goodsReceivedNoteId" integer,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP CONSTRAINT "StockMovement_createdAt_not_null1" NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL,
    kind public."StockMovementKind" NOT NULL,
    "warehouseId" integer,
    "stockTransferId" integer,
    CONSTRAINT "StockMovement_source_check" CHECK ((num_nonnulls("invoiceId", "goodsReceivedNoteId", "stockTransferId") <= 1))
);

--
-- Name: StockMovement_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."StockMovement_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: StockMovement_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."StockMovement_id_seq" OWNED BY public."StockMovement".id;

--
-- Name: StockTransfer; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."StockTransfer" (
    id integer NOT NULL,
    "stockTransferNumber" text NOT NULL,
    "fromWarehouseId" integer NOT NULL,
    "toWarehouseId" integer NOT NULL,
    status public."StockTransferStatus" DEFAULT 'pending'::public."StockTransferStatus" NOT NULL,
    remarks text,
    "cancelReason" text,
    "cancelledBy" text,
    "cancelledAt" timestamp(3) with time zone,
    "branchId" integer NOT NULL,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL,
    CONSTRAINT "StockTransfer_cancel_check" CHECK (
CASE
    WHEN (status = 'cancelled'::public."StockTransferStatus") THEN (("cancelReason" IS NOT NULL) AND ("cancelledAt" IS NOT NULL))
    ELSE (("cancelReason" IS NULL) AND ("cancelledBy" IS NULL) AND ("cancelledAt" IS NULL))
END),
    CONSTRAINT "StockTransfer_warehouses_check" CHECK (("fromWarehouseId" <> "toWarehouseId"))
);

--
-- Name: StockTransferItem; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."StockTransferItem" (
    id integer NOT NULL,
    "stockTransferId" integer NOT NULL,
    "lineNo" integer NOT NULL,
    "productId" text NOT NULL,
    quantity integer NOT NULL,
    "sentQuantity" integer DEFAULT 0 NOT NULL,
    "receivedQuantity" integer DEFAULT 0 NOT NULL,
    "invoiceId" integer,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL,
    CONSTRAINT "StockTransferItem_quantities_check" CHECK (((quantity >= 1) AND ("receivedQuantity" >= 0) AND ("receivedQuantity" <= "sentQuantity") AND ("sentQuantity" <= quantity)))
);

--
-- Name: StockTransferItem_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."StockTransferItem_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: StockTransferItem_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."StockTransferItem_id_seq" OWNED BY public."StockTransferItem".id;

--
-- Name: StockTransferReceipt; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."StockTransferReceipt" (
    id integer NOT NULL,
    "stockTransferId" integer NOT NULL,
    "receiptNo" integer NOT NULL,
    remarks text,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL
);

--
-- Name: StockTransferReceiptItem; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."StockTransferReceiptItem" (
    id integer NOT NULL,
    "receiptId" integer NOT NULL,
    "stockTransferItemId" integer NOT NULL,
    quantity integer NOT NULL,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL,
    CONSTRAINT "StockTransferReceiptItem_quantity_check" CHECK ((quantity > 0))
);

--
-- Name: StockTransferReceiptItem_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."StockTransferReceiptItem_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: StockTransferReceiptItem_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."StockTransferReceiptItem_id_seq" OWNED BY public."StockTransferReceiptItem".id;

--
-- Name: StockTransferReceipt_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."StockTransferReceipt_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: StockTransferReceipt_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."StockTransferReceipt_id_seq" OWNED BY public."StockTransferReceipt".id;

--
-- Name: StockTransferSerialItem; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."StockTransferSerialItem" (
    id integer NOT NULL,
    "stockTransferItemId" integer NOT NULL,
    "serialItemId" integer NOT NULL,
    "shipmentId" integer NOT NULL,
    "receiptId" integer,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL
);

--
-- Name: StockTransferSerialItem_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."StockTransferSerialItem_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: StockTransferSerialItem_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."StockTransferSerialItem_id_seq" OWNED BY public."StockTransferSerialItem".id;

--
-- Name: StockTransferShipment; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."StockTransferShipment" (
    id integer NOT NULL,
    "stockTransferId" integer NOT NULL,
    "shipmentNo" integer NOT NULL,
    remarks text,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL
);

--
-- Name: StockTransferShipmentItem; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."StockTransferShipmentItem" (
    id integer NOT NULL,
    "shipmentId" integer NOT NULL,
    "stockTransferItemId" integer NOT NULL,
    quantity integer NOT NULL,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL,
    CONSTRAINT "StockTransferShipmentItem_quantity_check" CHECK ((quantity > 0))
);

--
-- Name: StockTransferShipmentItem_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."StockTransferShipmentItem_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: StockTransferShipmentItem_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."StockTransferShipmentItem_id_seq" OWNED BY public."StockTransferShipmentItem".id;

--
-- Name: StockTransferShipment_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."StockTransferShipment_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: StockTransferShipment_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."StockTransferShipment_id_seq" OWNED BY public."StockTransferShipment".id;

--
-- Name: StockTransfer_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."StockTransfer_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: StockTransfer_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."StockTransfer_id_seq" OWNED BY public."StockTransfer".id;

--
-- Name: Supplier; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Supplier" (
    id text DEFAULT public.next_supplier_id() NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    phones text[] DEFAULT ARRAY[]::text[],
    email text,
    "houseNumber" text,
    street text,
    city text,
    district text,
    province text,
    country character(3) NOT NULL,
    "vatNumber" text,
    "tinNumber" text,
    "pvNumber" text,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL,
    "changedAtMs" bigint DEFAULT 0 CONSTRAINT "Supplier_changedAt_not_null" NOT NULL
);

--
-- Name: Troubleshoot; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Troubleshoot" (
    id integer NOT NULL,
    "troubleshootNumber" text NOT NULL,
    "isNonGp" boolean DEFAULT false NOT NULL,
    "customerId" text,
    "customerName" text,
    "customerPhone" text,
    "customerEmail" text,
    "oldInvoiceId" integer,
    "oldInvoiceNumber" text,
    "serialItemId" integer,
    "serialNumber" text,
    "productId" text,
    model text NOT NULL,
    "reportedAt" timestamp(3) with time zone NOT NULL,
    "installationDate" date NOT NULL,
    "installerName" text NOT NULL,
    "distributorName" text DEFAULT 'Gunda Power (Private) Limited'::text NOT NULL,
    country text NOT NULL,
    city text NOT NULL,
    "gridStandard" text,
    "softwareVersion" text,
    "dcInsulationOk" boolean,
    "errorDisplay" text,
    "errorCode" text,
    "errorMessage" text,
    "ledPower" boolean DEFAULT false NOT NULL,
    "ledOperation" boolean DEFAULT false NOT NULL,
    "ledAlarm" boolean DEFAULT false NOT NULL,
    "displayOn" boolean,
    "acVoltageL1" text,
    "acVoltageL2" text,
    "acVoltageL3" text,
    "acVoltageNPe" text,
    "gridPhase" public."TroubleshootGridPhase",
    "gridSystem" public."TroubleshootGridSystem",
    "pvVoltageDc1" text,
    "pvVoltageDc2" text,
    "pvVoltageDc3" text,
    "pvVoltageDc4" text,
    "batteryVoltage" text,
    "batteryCellVoltages" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "technicianName" text,
    "technicianPhone" text,
    "technicianEmail" text,
    "installerComments" text[] DEFAULT ARRAY[]::text[],
    "endUserName" text,
    "endUserPhone" text,
    "endUserEmail" text,
    "manufacturerReference" text,
    fee numeric(14,2),
    status public."TroubleshootStatus" DEFAULT 'inProgress'::public."TroubleshootStatus" NOT NULL,
    "confirmedBy" text,
    "confirmedAt" timestamp(3) with time zone,
    "emailSentBy" text,
    "emailSentAt" timestamp(3) with time zone,
    "emailTo" text,
    "emailCc" text[] DEFAULT ARRAY[]::text[],
    "emailSubject" text,
    "emailBody" text,
    "cancelReason" text,
    "cancelledBy" text,
    "cancelledAt" timestamp(3) with time zone,
    "branchId" integer NOT NULL,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL,
    "faultyUnitReceived" boolean DEFAULT false NOT NULL,
    "letterReceived" boolean DEFAULT false NOT NULL,
    CONSTRAINT "Troubleshoot_cancel_check" CHECK (
CASE
    WHEN (status = 'cancelled'::public."TroubleshootStatus") THEN (("cancelReason" IS NOT NULL) AND ("cancelledAt" IS NOT NULL))
    ELSE (("cancelReason" IS NULL) AND ("cancelledBy" IS NULL) AND ("cancelledAt" IS NULL))
END),
    CONSTRAINT "Troubleshoot_confirm_check" CHECK ((((status <> 'inProgress'::public."TroubleshootStatus") OR (("confirmedBy" IS NULL) AND ("confirmedAt" IS NULL))) AND ((status <> ALL (ARRAY['replacementConfirmed'::public."TroubleshootStatus", 'emailSent'::public."TroubleshootStatus", 'invoiced'::public."TroubleshootStatus", 'issued'::public."TroubleshootStatus"])) OR ("confirmedAt" IS NOT NULL)))),
    CONSTRAINT "Troubleshoot_customer_check" CHECK (
CASE
    WHEN "isNonGp" THEN (("customerId" IS NULL) AND ("customerName" IS NOT NULL) AND ("customerPhone" IS NOT NULL) AND ("oldInvoiceId" IS NULL))
    ELSE (("customerId" IS NOT NULL) AND ("customerName" IS NULL) AND ("customerPhone" IS NULL) AND ("customerEmail" IS NULL) AND ("serialNumber" IS NOT NULL))
END),
    CONSTRAINT "Troubleshoot_email_check" CHECK (((("emailSentAt" IS NULL) OR (("emailTo" IS NOT NULL) AND ("emailSubject" IS NOT NULL) AND ("emailBody" IS NOT NULL))) AND ((status <> 'emailSent'::public."TroubleshootStatus") OR ("emailSentAt" IS NOT NULL)))),
    CONSTRAINT "Troubleshoot_fee_check" CHECK (((fee IS NULL) OR (fee > (0)::numeric))),
    CONSTRAINT "Troubleshoot_text_check" CHECK (((btrim(model) <> ''::text) AND (("oldInvoiceId" IS NULL) OR ("oldInvoiceNumber" IS NOT NULL)) AND (("serialItemId" IS NULL) OR ("serialNumber" IS NOT NULL))))
);

--
-- Name: TroubleshootEvent; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."TroubleshootEvent" (
    id integer NOT NULL,
    "troubleshootId" integer NOT NULL,
    action public."TroubleshootAction" NOT NULL,
    "fromStatus" public."TroubleshootStatus",
    "toStatus" public."TroubleshootStatus" NOT NULL,
    detail text,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL,
    CONSTRAINT "TroubleshootEvent_detail_check" CHECK (((action <> 'invoiceCancelled'::public."TroubleshootAction") OR ((detail IS NOT NULL) AND (btrim(detail) <> ''::text))))
);

--
-- Name: TroubleshootEvent_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."TroubleshootEvent_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: TroubleshootEvent_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."TroubleshootEvent_id_seq" OWNED BY public."TroubleshootEvent".id;

--
-- Name: Troubleshoot_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."Troubleshoot_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: Troubleshoot_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."Troubleshoot_id_seq" OWNED BY public."Troubleshoot".id;

--
-- Name: User; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."User" (
    id text DEFAULT public.next_user_id() NOT NULL,
    email text NOT NULL,
    name text NOT NULL,
    "passwordHash" text NOT NULL,
    "roleId" text NOT NULL,
    "createdBy" text NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false CONSTRAINT "User_isActive_not_null" NOT NULL,
    "branchId" integer NOT NULL
);

--
-- Name: UserDropdown; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."UserDropdown" (
    id text NOT NULL,
    source public."UserDropdownSource" DEFAULT 'roles'::public."UserDropdownSource" NOT NULL,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL
);

--
-- Name: UserDropdownRole; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."UserDropdownRole" (
    "dropdownId" text NOT NULL,
    "roleId" text NOT NULL
);

--
-- Name: UserDropdownUser; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."UserDropdownUser" (
    "dropdownId" text NOT NULL,
    "userId" text NOT NULL
);

--
-- Name: Warehouse; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Warehouse" (
    id integer NOT NULL,
    name text NOT NULL,
    "createdBy" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "modifiedBy" text,
    "modifiedAt" timestamp(3) with time zone,
    "isDeleted" boolean DEFAULT false NOT NULL,
    "separateVerifierAndIssuer" boolean DEFAULT true NOT NULL
);

--
-- Name: Warehouse_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public."Warehouse_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: Warehouse_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public."Warehouse_id_seq" OWNED BY public."Warehouse".id;

--
-- Name: accessory_number_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.accessory_number_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: category_number_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.category_number_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: customer_number_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.customer_number_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: delivery_note_number_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.delivery_note_number_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: grn_number_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.grn_number_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: internal_requisition_number_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.internal_requisition_number_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: permission_number_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.permission_number_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: product_number_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.product_number_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: purchase_order_number_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.purchase_order_number_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: quotation_number_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.quotation_number_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: role_number_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.role_number_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: sales_order_number_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sales_order_number_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: stock_version_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.stock_version_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: supplier_number_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.supplier_number_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: user_number_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.user_number_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: Approval id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Approval" ALTER COLUMN id SET DEFAULT nextval('public."Approval_id_seq"'::regclass);

--
-- Name: Branch id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Branch" ALTER COLUMN id SET DEFAULT nextval('public."Branch_id_seq"'::regclass);

--
-- Name: CostMovement id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."CostMovement" ALTER COLUMN id SET DEFAULT nextval('public."CostMovement_id_seq"'::regclass);

--
-- Name: DeliveryNote id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DeliveryNote" ALTER COLUMN id SET DEFAULT nextval('public."DeliveryNote_id_seq"'::regclass);

--
-- Name: GoodsReceivedNote id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."GoodsReceivedNote" ALTER COLUMN id SET DEFAULT nextval('public."GoodsReceivedNote_id_seq"'::regclass);

--
-- Name: GoodsReceivedNoteDelivery id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."GoodsReceivedNoteDelivery" ALTER COLUMN id SET DEFAULT nextval('public."GoodsReceivedNoteDelivery_id_seq"'::regclass);

--
-- Name: GoodsReceivedNoteDeliveryItem id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."GoodsReceivedNoteDeliveryItem" ALTER COLUMN id SET DEFAULT nextval('public."GoodsReceivedNoteDeliveryItem_id_seq"'::regclass);

--
-- Name: GoodsReceivedNoteItem id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."GoodsReceivedNoteItem" ALTER COLUMN id SET DEFAULT nextval('public."GoodsReceivedNoteItem_id_seq"'::regclass);

--
-- Name: InternalRequisition id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."InternalRequisition" ALTER COLUMN id SET DEFAULT nextval('public."InternalRequisition_id_seq"'::regclass);

--
-- Name: InternalRequisitionItem id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."InternalRequisitionItem" ALTER COLUMN id SET DEFAULT nextval('public."InternalRequisitionItem_id_seq"'::regclass);

--
-- Name: Invoice id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Invoice" ALTER COLUMN id SET DEFAULT nextval('public."Invoice_id_seq"'::regclass);

--
-- Name: InvoiceItem id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."InvoiceItem" ALTER COLUMN id SET DEFAULT nextval('public."InvoiceItem_id_seq"'::regclass);

--
-- Name: InvoiceSerialItem id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."InvoiceSerialItem" ALTER COLUMN id SET DEFAULT nextval('public."InvoiceSerialItem_id_seq"'::regclass);

--
-- Name: PriceMovement id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PriceMovement" ALTER COLUMN id SET DEFAULT nextval('public."PriceMovement_id_seq"'::regclass);

--
-- Name: ProductAccessory id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProductAccessory" ALTER COLUMN id SET DEFAULT nextval('public."ProductAccessory_id_seq"'::regclass);

--
-- Name: PurchaseOrder id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PurchaseOrder" ALTER COLUMN id SET DEFAULT nextval('public."PurchaseOrder_id_seq"'::regclass);

--
-- Name: PurchaseOrderItem id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PurchaseOrderItem" ALTER COLUMN id SET DEFAULT nextval('public."PurchaseOrderItem_id_seq"'::regclass);

--
-- Name: Quotation id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Quotation" ALTER COLUMN id SET DEFAULT nextval('public."Quotation_id_seq"'::regclass);

--
-- Name: QuotationItem id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."QuotationItem" ALTER COLUMN id SET DEFAULT nextval('public."QuotationItem_id_seq"'::regclass);

--
-- Name: Repair id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Repair" ALTER COLUMN id SET DEFAULT nextval('public."Repair_id_seq"'::regclass);

--
-- Name: RepairJobEvent id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RepairJobEvent" ALTER COLUMN id SET DEFAULT nextval('public."RepairJobEvent_id_seq"'::regclass);

--
-- Name: RepairPart id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RepairPart" ALTER COLUMN id SET DEFAULT nextval('public."RepairPart_id_seq"'::regclass);

--
-- Name: RepairReceivedNote id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RepairReceivedNote" ALTER COLUMN id SET DEFAULT nextval('public."RepairReceivedNote_id_seq"'::regclass);

--
-- Name: RepairReceivedNoteItem id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RepairReceivedNoteItem" ALTER COLUMN id SET DEFAULT nextval('public."RepairReceivedNoteItem_id_seq"'::regclass);

--
-- Name: RepairSerialItem id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RepairSerialItem" ALTER COLUMN id SET DEFAULT nextval('public."RepairSerialItem_id_seq"'::regclass);

--
-- Name: SalesOrder id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SalesOrder" ALTER COLUMN id SET DEFAULT nextval('public."SalesOrder_id_seq"'::regclass);

--
-- Name: SerialItem id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SerialItem" ALTER COLUMN id SET DEFAULT nextval('public."SerialItem_id_seq"'::regclass);

--
-- Name: SerialItemAccessory id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SerialItemAccessory" ALTER COLUMN id SET DEFAULT nextval('public."SerialItemAccessory_id_seq"'::regclass);

--
-- Name: SerialItemMovement id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SerialItemMovement" ALTER COLUMN id SET DEFAULT nextval('public."SerialItemMovement_id_seq"'::regclass);

--
-- Name: StockMovement id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockMovement" ALTER COLUMN id SET DEFAULT nextval('public."StockMovement_id_seq"'::regclass);

--
-- Name: StockTransfer id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransfer" ALTER COLUMN id SET DEFAULT nextval('public."StockTransfer_id_seq"'::regclass);

--
-- Name: StockTransferItem id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransferItem" ALTER COLUMN id SET DEFAULT nextval('public."StockTransferItem_id_seq"'::regclass);

--
-- Name: StockTransferReceipt id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransferReceipt" ALTER COLUMN id SET DEFAULT nextval('public."StockTransferReceipt_id_seq"'::regclass);

--
-- Name: StockTransferReceiptItem id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransferReceiptItem" ALTER COLUMN id SET DEFAULT nextval('public."StockTransferReceiptItem_id_seq"'::regclass);

--
-- Name: StockTransferSerialItem id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransferSerialItem" ALTER COLUMN id SET DEFAULT nextval('public."StockTransferSerialItem_id_seq"'::regclass);

--
-- Name: StockTransferShipment id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransferShipment" ALTER COLUMN id SET DEFAULT nextval('public."StockTransferShipment_id_seq"'::regclass);

--
-- Name: StockTransferShipmentItem id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransferShipmentItem" ALTER COLUMN id SET DEFAULT nextval('public."StockTransferShipmentItem_id_seq"'::regclass);

--
-- Name: Troubleshoot id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Troubleshoot" ALTER COLUMN id SET DEFAULT nextval('public."Troubleshoot_id_seq"'::regclass);

--
-- Name: TroubleshootEvent id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TroubleshootEvent" ALTER COLUMN id SET DEFAULT nextval('public."TroubleshootEvent_id_seq"'::regclass);

--
-- Name: Warehouse id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Warehouse" ALTER COLUMN id SET DEFAULT nextval('public."Warehouse_id_seq"'::regclass);

--
-- Name: Accessory Accessory_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Accessory"
    ADD CONSTRAINT "Accessory_pkey" PRIMARY KEY (id);

ALTER TABLE public."Accessory" CLUSTER ON "Accessory_pkey";

--
-- Name: ApprovalRule ApprovalRule_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ApprovalRule"
    ADD CONSTRAINT "ApprovalRule_pkey" PRIMARY KEY (id);

ALTER TABLE public."ApprovalRule" CLUSTER ON "ApprovalRule_pkey";

--
-- Name: Approval Approval_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Approval"
    ADD CONSTRAINT "Approval_pkey" PRIMARY KEY (id);

ALTER TABLE public."Approval" CLUSTER ON "Approval_pkey";

--
-- Name: Branch Branch_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Branch"
    ADD CONSTRAINT "Branch_pkey" PRIMARY KEY (id);

--
-- Name: Category Category_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Category"
    ADD CONSTRAINT "Category_pkey" PRIMARY KEY (id);

ALTER TABLE public."Category" CLUSTER ON "Category_pkey";

--
-- Name: CostMovement CostMovement_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."CostMovement"
    ADD CONSTRAINT "CostMovement_pkey" PRIMARY KEY (id);

ALTER TABLE public."CostMovement" CLUSTER ON "CostMovement_pkey";

--
-- Name: Customer Customer_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Customer"
    ADD CONSTRAINT "Customer_pkey" PRIMARY KEY (id);

ALTER TABLE public."Customer" CLUSTER ON "Customer_pkey";

--
-- Name: DeliveryNote DeliveryNote_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DeliveryNote"
    ADD CONSTRAINT "DeliveryNote_pkey" PRIMARY KEY (id);

ALTER TABLE public."DeliveryNote" CLUSTER ON "DeliveryNote_pkey";

--
-- Name: GoodsReceivedNoteDeliveryItem GoodsReceivedNoteDeliveryItem_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."GoodsReceivedNoteDeliveryItem"
    ADD CONSTRAINT "GoodsReceivedNoteDeliveryItem_pkey" PRIMARY KEY (id);

ALTER TABLE public."GoodsReceivedNoteDeliveryItem" CLUSTER ON "GoodsReceivedNoteDeliveryItem_pkey";

--
-- Name: GoodsReceivedNoteDelivery GoodsReceivedNoteDelivery_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."GoodsReceivedNoteDelivery"
    ADD CONSTRAINT "GoodsReceivedNoteDelivery_pkey" PRIMARY KEY (id);

ALTER TABLE public."GoodsReceivedNoteDelivery" CLUSTER ON "GoodsReceivedNoteDelivery_pkey";

--
-- Name: GoodsReceivedNoteItem GoodsReceivedNoteItem_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."GoodsReceivedNoteItem"
    ADD CONSTRAINT "GoodsReceivedNoteItem_pkey" PRIMARY KEY (id);

ALTER TABLE public."GoodsReceivedNoteItem" CLUSTER ON "GoodsReceivedNoteItem_pkey";

--
-- Name: GoodsReceivedNote GoodsReceivedNote_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."GoodsReceivedNote"
    ADD CONSTRAINT "GoodsReceivedNote_pkey" PRIMARY KEY (id);

ALTER TABLE public."GoodsReceivedNote" CLUSTER ON "GoodsReceivedNote_pkey";

--
-- Name: InternalRequisitionItem InternalRequisitionItem_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."InternalRequisitionItem"
    ADD CONSTRAINT "InternalRequisitionItem_pkey" PRIMARY KEY (id);

ALTER TABLE public."InternalRequisitionItem" CLUSTER ON "InternalRequisitionItem_pkey";

--
-- Name: InternalRequisition InternalRequisition_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."InternalRequisition"
    ADD CONSTRAINT "InternalRequisition_pkey" PRIMARY KEY (id);

ALTER TABLE public."InternalRequisition" CLUSTER ON "InternalRequisition_pkey";

--
-- Name: InvoiceItem InvoiceItem_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."InvoiceItem"
    ADD CONSTRAINT "InvoiceItem_pkey" PRIMARY KEY (id);

ALTER TABLE public."InvoiceItem" CLUSTER ON "InvoiceItem_pkey";

--
-- Name: InvoiceSerialItem InvoiceSerialItem_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."InvoiceSerialItem"
    ADD CONSTRAINT "InvoiceSerialItem_pkey" PRIMARY KEY (id);

ALTER TABLE public."InvoiceSerialItem" CLUSTER ON "InvoiceSerialItem_pkey";

--
-- Name: Invoice Invoice_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Invoice"
    ADD CONSTRAINT "Invoice_pkey" PRIMARY KEY (id);

ALTER TABLE public."Invoice" CLUSTER ON "Invoice_pkey";

--
-- Name: NumberSequence NumberSequence_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."NumberSequence"
    ADD CONSTRAINT "NumberSequence_pkey" PRIMARY KEY (code, period, branch);

ALTER TABLE public."NumberSequence" CLUSTER ON "NumberSequence_pkey";

--
-- Name: Permission Permission_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Permission"
    ADD CONSTRAINT "Permission_pkey" PRIMARY KEY (id);

ALTER TABLE public."Permission" CLUSTER ON "Permission_pkey";

--
-- Name: PriceMovement PriceMovement_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PriceMovement"
    ADD CONSTRAINT "PriceMovement_pkey" PRIMARY KEY (id);

ALTER TABLE public."PriceMovement" CLUSTER ON "PriceMovement_pkey";

--
-- Name: ProductAccessory ProductAccessory_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProductAccessory"
    ADD CONSTRAINT "ProductAccessory_pkey" PRIMARY KEY (id);

ALTER TABLE public."ProductAccessory" CLUSTER ON "ProductAccessory_pkey";

--
-- Name: Product Product_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Product"
    ADD CONSTRAINT "Product_pkey" PRIMARY KEY (id);

ALTER TABLE public."Product" CLUSTER ON "Product_pkey";

--
-- Name: PurchaseOrderItem PurchaseOrderItem_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PurchaseOrderItem"
    ADD CONSTRAINT "PurchaseOrderItem_pkey" PRIMARY KEY (id);

ALTER TABLE public."PurchaseOrderItem" CLUSTER ON "PurchaseOrderItem_pkey";

--
-- Name: PurchaseOrder PurchaseOrder_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PurchaseOrder"
    ADD CONSTRAINT "PurchaseOrder_pkey" PRIMARY KEY (id);

ALTER TABLE public."PurchaseOrder" CLUSTER ON "PurchaseOrder_pkey";

--
-- Name: QuotationItem QuotationItem_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."QuotationItem"
    ADD CONSTRAINT "QuotationItem_pkey" PRIMARY KEY (id);

ALTER TABLE public."QuotationItem" CLUSTER ON "QuotationItem_pkey";

--
-- Name: Quotation Quotation_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Quotation"
    ADD CONSTRAINT "Quotation_pkey" PRIMARY KEY (id);

ALTER TABLE public."Quotation" CLUSTER ON "Quotation_pkey";

--
-- Name: RepairJobEvent RepairJobEvent_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RepairJobEvent"
    ADD CONSTRAINT "RepairJobEvent_pkey" PRIMARY KEY (id);

--
-- Name: RepairPart RepairPart_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RepairPart"
    ADD CONSTRAINT "RepairPart_pkey" PRIMARY KEY (id);

--
-- Name: RepairReceivedNoteItem RepairReceivedNoteItem_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RepairReceivedNoteItem"
    ADD CONSTRAINT "RepairReceivedNoteItem_pkey" PRIMARY KEY (id);

--
-- Name: RepairReceivedNote RepairReceivedNote_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RepairReceivedNote"
    ADD CONSTRAINT "RepairReceivedNote_pkey" PRIMARY KEY (id);

--
-- Name: RepairSerialItem RepairSerialItem_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RepairSerialItem"
    ADD CONSTRAINT "RepairSerialItem_pkey" PRIMARY KEY (id);

--
-- Name: Repair Repair_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Repair"
    ADD CONSTRAINT "Repair_pkey" PRIMARY KEY (id);

--
-- Name: RolePermission RolePermission_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RolePermission"
    ADD CONSTRAINT "RolePermission_pkey" PRIMARY KEY ("roleId", "permissionId");

ALTER TABLE public."RolePermission" CLUSTER ON "RolePermission_pkey";

--
-- Name: Role Role_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Role"
    ADD CONSTRAINT "Role_pkey" PRIMARY KEY (id);

ALTER TABLE public."Role" CLUSTER ON "Role_pkey";

--
-- Name: SalesOrder SalesOrder_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SalesOrder"
    ADD CONSTRAINT "SalesOrder_pkey" PRIMARY KEY (id);

--
-- Name: SerialItemAccessory SerialItemAccessory_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SerialItemAccessory"
    ADD CONSTRAINT "SerialItemAccessory_pkey" PRIMARY KEY (id);

ALTER TABLE public."SerialItemAccessory" CLUSTER ON "SerialItemAccessory_pkey";

--
-- Name: SerialItemMovement SerialItemMovement_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SerialItemMovement"
    ADD CONSTRAINT "SerialItemMovement_pkey" PRIMARY KEY (id);

ALTER TABLE public."SerialItemMovement" CLUSTER ON "SerialItemMovement_pkey";

--
-- Name: SerialItem SerialItem_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SerialItem"
    ADD CONSTRAINT "SerialItem_pkey" PRIMARY KEY (id);

ALTER TABLE public."SerialItem" CLUSTER ON "SerialItem_pkey";

--
-- Name: Session Session_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Session"
    ADD CONSTRAINT "Session_pkey" PRIMARY KEY (id);

ALTER TABLE public."Session" CLUSTER ON "Session_pkey";

--
-- Name: Setting Setting_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Setting"
    ADD CONSTRAINT "Setting_pkey" PRIMARY KEY (id);

ALTER TABLE public."Setting" CLUSTER ON "Setting_pkey";

--
-- Name: StockLevel StockLevel_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockLevel"
    ADD CONSTRAINT "StockLevel_pkey" PRIMARY KEY ("productId", "warehouseId");

--
-- Name: StockMovement StockMovement_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockMovement"
    ADD CONSTRAINT "StockMovement_pkey" PRIMARY KEY (id);

ALTER TABLE public."StockMovement" CLUSTER ON "StockMovement_pkey";

--
-- Name: StockTransferItem StockTransferItem_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransferItem"
    ADD CONSTRAINT "StockTransferItem_pkey" PRIMARY KEY (id);

--
-- Name: StockTransferReceiptItem StockTransferReceiptItem_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransferReceiptItem"
    ADD CONSTRAINT "StockTransferReceiptItem_pkey" PRIMARY KEY (id);

--
-- Name: StockTransferReceipt StockTransferReceipt_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransferReceipt"
    ADD CONSTRAINT "StockTransferReceipt_pkey" PRIMARY KEY (id);

--
-- Name: StockTransferSerialItem StockTransferSerialItem_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransferSerialItem"
    ADD CONSTRAINT "StockTransferSerialItem_pkey" PRIMARY KEY (id);

--
-- Name: StockTransferShipmentItem StockTransferShipmentItem_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransferShipmentItem"
    ADD CONSTRAINT "StockTransferShipmentItem_pkey" PRIMARY KEY (id);

--
-- Name: StockTransferShipment StockTransferShipment_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransferShipment"
    ADD CONSTRAINT "StockTransferShipment_pkey" PRIMARY KEY (id);

--
-- Name: StockTransfer StockTransfer_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransfer"
    ADD CONSTRAINT "StockTransfer_pkey" PRIMARY KEY (id);

--
-- Name: Supplier Supplier_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Supplier"
    ADD CONSTRAINT "Supplier_pkey" PRIMARY KEY (id);

ALTER TABLE public."Supplier" CLUSTER ON "Supplier_pkey";

--
-- Name: TroubleshootEvent TroubleshootEvent_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TroubleshootEvent"
    ADD CONSTRAINT "TroubleshootEvent_pkey" PRIMARY KEY (id);

--
-- Name: Troubleshoot Troubleshoot_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Troubleshoot"
    ADD CONSTRAINT "Troubleshoot_pkey" PRIMARY KEY (id);

--
-- Name: UserDropdownRole UserDropdownRole_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."UserDropdownRole"
    ADD CONSTRAINT "UserDropdownRole_pkey" PRIMARY KEY ("dropdownId", "roleId");

--
-- Name: UserDropdownUser UserDropdownUser_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."UserDropdownUser"
    ADD CONSTRAINT "UserDropdownUser_pkey" PRIMARY KEY ("dropdownId", "userId");

--
-- Name: UserDropdown UserDropdown_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."UserDropdown"
    ADD CONSTRAINT "UserDropdown_pkey" PRIMARY KEY (id);

ALTER TABLE public."UserDropdown" CLUSTER ON "UserDropdown_pkey";

--
-- Name: User User_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."User"
    ADD CONSTRAINT "User_pkey" PRIMARY KEY (id);

ALTER TABLE public."User" CLUSTER ON "User_pkey";

--
-- Name: Warehouse Warehouse_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Warehouse"
    ADD CONSTRAINT "Warehouse_pkey" PRIMARY KEY (id);

--
-- Name: Accessory_name_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Accessory_name_key" ON public."Accessory" USING btree (lower(name)) WHERE (NOT "isDeleted");

--
-- Name: Accessory_productId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Accessory_productId_idx" ON public."Accessory" USING btree ("productId");

--
-- Name: Approval_screen_documentId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Approval_screen_documentId_idx" ON public."Approval" USING btree (screen, "documentId");

--
-- Name: Branch_code_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Branch_code_key" ON public."Branch" USING btree (code);

--
-- Name: Branch_name_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Branch_name_key" ON public."Branch" USING btree (name);

--
-- Name: Category_name_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Category_name_key" ON public."Category" USING btree (lower(name)) WHERE (NOT "isDeleted");

--
-- Name: CostMovement_productId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "CostMovement_productId_createdAt_idx" ON public."CostMovement" USING btree ("productId", "createdAt");

--
-- Name: Customer_changedAtMs_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Customer_changedAtMs_idx" ON public."Customer" USING btree ("changedAtMs");

--
-- Name: Customer_city_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Customer_city_idx" ON public."Customer" USING btree (city);

--
-- Name: Customer_code_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Customer_code_idx" ON public."Customer" USING btree (code);

--
-- Name: Customer_code_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Customer_code_key" ON public."Customer" USING btree (upper(code)) WHERE (NOT "isDeleted");

--
-- Name: Customer_code_trgm_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Customer_code_trgm_idx" ON public."Customer" USING gin (code public.gin_trgm_ops);

--
-- Name: Customer_district_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Customer_district_idx" ON public."Customer" USING btree (district);

--
-- Name: Customer_email_trgm_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Customer_email_trgm_idx" ON public."Customer" USING gin (email public.gin_trgm_ops);

--
-- Name: Customer_name_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Customer_name_idx" ON public."Customer" USING btree (name);

--
-- Name: Customer_name_trgm_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Customer_name_trgm_idx" ON public."Customer" USING gin (name public.gin_trgm_ops);

--
-- Name: Customer_phones_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Customer_phones_idx" ON public."Customer" USING gin (phones);

--
-- Name: Customer_salesPersonId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Customer_salesPersonId_idx" ON public."Customer" USING btree ("salesPersonId");

--
-- Name: Customer_tinNumber_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Customer_tinNumber_idx" ON public."Customer" USING btree ("tinNumber");

--
-- Name: Customer_vatNumber_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Customer_vatNumber_idx" ON public."Customer" USING btree ("vatNumber");

--
-- Name: DeliveryNote_branchId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "DeliveryNote_branchId_idx" ON public."DeliveryNote" USING btree ("branchId");

--
-- Name: DeliveryNote_deliveryNoteNumber_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "DeliveryNote_deliveryNoteNumber_key" ON public."DeliveryNote" USING btree ("deliveryNoteNumber");

--
-- Name: DeliveryNote_deliveryNoteNumber_trgm_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "DeliveryNote_deliveryNoteNumber_trgm_idx" ON public."DeliveryNote" USING gin ("deliveryNoteNumber" public.gin_trgm_ops);

--
-- Name: DeliveryNote_invoiceId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "DeliveryNote_invoiceId_key" ON public."DeliveryNote" USING btree ("invoiceId");

--
-- Name: DeliveryNote_itemIssuerId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "DeliveryNote_itemIssuerId_idx" ON public."DeliveryNote" USING btree ("itemIssuerId");

--
-- Name: DeliveryNote_itemVerifierId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "DeliveryNote_itemVerifierId_idx" ON public."DeliveryNote" USING btree ("itemVerifierId");

--
-- Name: DeliveryNote_status_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "DeliveryNote_status_id_idx" ON public."DeliveryNote" USING btree (status, id);

--
-- Name: DeliveryNote_warehouseId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "DeliveryNote_warehouseId_idx" ON public."DeliveryNote" USING btree ("warehouseId");

--
-- Name: GoodsReceivedNoteDeliveryItem_deliveryId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "GoodsReceivedNoteDeliveryItem_deliveryId_idx" ON public."GoodsReceivedNoteDeliveryItem" USING btree ("deliveryId");

--
-- Name: GoodsReceivedNoteDeliveryItem_goodsReceivedNoteItemId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "GoodsReceivedNoteDeliveryItem_goodsReceivedNoteItemId_idx" ON public."GoodsReceivedNoteDeliveryItem" USING btree ("goodsReceivedNoteItemId");

--
-- Name: GoodsReceivedNoteDeliveryItem_productId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "GoodsReceivedNoteDeliveryItem_productId_idx" ON public."GoodsReceivedNoteDeliveryItem" USING btree ("productId");

--
-- Name: GoodsReceivedNoteDelivery_goodsReceivedNoteId_deliveryNo_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "GoodsReceivedNoteDelivery_goodsReceivedNoteId_deliveryNo_key" ON public."GoodsReceivedNoteDelivery" USING btree ("goodsReceivedNoteId", "deliveryNo");

--
-- Name: GoodsReceivedNoteDelivery_supplierInvoiceNumber_trgm_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "GoodsReceivedNoteDelivery_supplierInvoiceNumber_trgm_idx" ON public."GoodsReceivedNoteDelivery" USING gin ("supplierInvoiceNumber" public.gin_trgm_ops);

--
-- Name: GoodsReceivedNoteDelivery_warehouseId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "GoodsReceivedNoteDelivery_warehouseId_idx" ON public."GoodsReceivedNoteDelivery" USING btree ("warehouseId");

--
-- Name: GoodsReceivedNoteItem_goodsReceivedNoteId_lineNo_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "GoodsReceivedNoteItem_goodsReceivedNoteId_lineNo_idx" ON public."GoodsReceivedNoteItem" USING btree ("goodsReceivedNoteId", "lineNo");

--
-- Name: GoodsReceivedNoteItem_productId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "GoodsReceivedNoteItem_productId_idx" ON public."GoodsReceivedNoteItem" USING btree ("productId");

--
-- Name: GoodsReceivedNoteItem_product_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "GoodsReceivedNoteItem_product_key" ON public."GoodsReceivedNoteItem" USING btree ("goodsReceivedNoteId", "productId") WHERE (NOT "isDeleted");

--
-- Name: GoodsReceivedNote_branchId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "GoodsReceivedNote_branchId_idx" ON public."GoodsReceivedNote" USING btree ("branchId");

--
-- Name: GoodsReceivedNote_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "GoodsReceivedNote_createdAt_idx" ON public."GoodsReceivedNote" USING btree ("createdAt");

--
-- Name: GoodsReceivedNote_grnNumber_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "GoodsReceivedNote_grnNumber_key" ON public."GoodsReceivedNote" USING btree ("grnNumber");

--
-- Name: GoodsReceivedNote_grnNumber_trgm_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "GoodsReceivedNote_grnNumber_trgm_idx" ON public."GoodsReceivedNote" USING gin ("grnNumber" public.gin_trgm_ops);

--
-- Name: GoodsReceivedNote_one_per_requisition; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "GoodsReceivedNote_one_per_requisition" ON public."GoodsReceivedNote" USING btree ("internalRequisitionId") WHERE (NOT "isDeleted");

--
-- Name: GoodsReceivedNote_status_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "GoodsReceivedNote_status_id_idx" ON public."GoodsReceivedNote" USING btree (status, id);

--
-- Name: GoodsReceivedNote_supplierId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "GoodsReceivedNote_supplierId_idx" ON public."GoodsReceivedNote" USING btree ("supplierId");

--
-- Name: InternalRequisitionItem_internalRequisitionId_lineNo_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "InternalRequisitionItem_internalRequisitionId_lineNo_idx" ON public."InternalRequisitionItem" USING btree ("internalRequisitionId", "lineNo");

--
-- Name: InternalRequisitionItem_productId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "InternalRequisitionItem_productId_idx" ON public."InternalRequisitionItem" USING btree ("productId");

--
-- Name: InternalRequisition_branchId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "InternalRequisition_branchId_idx" ON public."InternalRequisition" USING btree ("branchId");

--
-- Name: InternalRequisition_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "InternalRequisition_createdAt_idx" ON public."InternalRequisition" USING btree ("createdAt");

--
-- Name: InternalRequisition_internalRequisitionNumber_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "InternalRequisition_internalRequisitionNumber_key" ON public."InternalRequisition" USING btree ("internalRequisitionNumber");

--
-- Name: InternalRequisition_internalRequisitionNumber_trgm_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "InternalRequisition_internalRequisitionNumber_trgm_idx" ON public."InternalRequisition" USING gin ("internalRequisitionNumber" public.gin_trgm_ops);

--
-- Name: InternalRequisition_status_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "InternalRequisition_status_id_idx" ON public."InternalRequisition" USING btree (status, id);

--
-- Name: InternalRequisition_supplierId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "InternalRequisition_supplierId_idx" ON public."InternalRequisition" USING btree ("supplierId");

--
-- Name: InvoiceItem_invoiceId_lineNo_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "InvoiceItem_invoiceId_lineNo_idx" ON public."InvoiceItem" USING btree ("invoiceId", "lineNo");

--
-- Name: InvoiceItem_productId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "InvoiceItem_productId_idx" ON public."InvoiceItem" USING btree ("productId");

--
-- Name: InvoiceSerialItem_invoiceId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "InvoiceSerialItem_invoiceId_idx" ON public."InvoiceSerialItem" USING btree ("invoiceId");

--
-- Name: InvoiceSerialItem_productId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "InvoiceSerialItem_productId_idx" ON public."InvoiceSerialItem" USING btree ("productId");

--
-- Name: InvoiceSerialItem_serialItemId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "InvoiceSerialItem_serialItemId_idx" ON public."InvoiceSerialItem" USING btree ("serialItemId");

--
-- Name: InvoiceSerialItem_serialItemId_live_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "InvoiceSerialItem_serialItemId_live_key" ON public."InvoiceSerialItem" USING btree ("serialItemId") WHERE (("releasedAt" IS NULL) AND (NOT "isDeleted"));

--
-- Name: Invoice_branchId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Invoice_branchId_idx" ON public."Invoice" USING btree ("branchId");

--
-- Name: Invoice_cancelledBy_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Invoice_cancelledBy_idx" ON public."Invoice" USING btree ("cancelledBy");

--
-- Name: Invoice_customerId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Invoice_customerId_idx" ON public."Invoice" USING btree ("customerId");

--
-- Name: Invoice_draftNumber_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Invoice_draftNumber_key" ON public."Invoice" USING btree ("draftNumber");

--
-- Name: Invoice_draftNumber_trgm_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Invoice_draftNumber_trgm_idx" ON public."Invoice" USING gin ("draftNumber" public.gin_trgm_ops);

--
-- Name: Invoice_dueDate_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Invoice_dueDate_idx" ON public."Invoice" USING btree ("dueDate");

--
-- Name: Invoice_finalizedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Invoice_finalizedAt_idx" ON public."Invoice" USING btree ("finalizedAt");

--
-- Name: Invoice_finalizedBy_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Invoice_finalizedBy_idx" ON public."Invoice" USING btree ("finalizedBy");

--
-- Name: Invoice_invoiceNumber_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Invoice_invoiceNumber_key" ON public."Invoice" USING btree ("invoiceNumber");

--
-- Name: Invoice_invoiceNumber_trgm_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Invoice_invoiceNumber_trgm_idx" ON public."Invoice" USING gin ("invoiceNumber" public.gin_trgm_ops);

--
-- Name: Invoice_oldInvoiceId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Invoice_oldInvoiceId_idx" ON public."Invoice" USING btree ("oldInvoiceId");

--
-- Name: Invoice_oldSerialItemId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Invoice_oldSerialItemId_idx" ON public."Invoice" USING btree ("oldSerialItemId");

--
-- Name: Invoice_quotationId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Invoice_quotationId_idx" ON public."Invoice" USING btree ("quotationId");

--
-- Name: Invoice_quotationId_live_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Invoice_quotationId_live_key" ON public."Invoice" USING btree ("quotationId") WHERE (status <> ALL (ARRAY['cancelled'::public."InvoiceStatus", 'cancelledAfterFinalized'::public."InvoiceStatus"]));

--
-- Name: Invoice_repairId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Invoice_repairId_idx" ON public."Invoice" USING btree ("repairId");

--
-- Name: Invoice_repairId_live_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Invoice_repairId_live_key" ON public."Invoice" USING btree ("repairId") WHERE (status <> ALL (ARRAY['cancelled'::public."InvoiceStatus", 'cancelledAfterFinalized'::public."InvoiceStatus"]));

--
-- Name: Invoice_salesManagerId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Invoice_salesManagerId_idx" ON public."Invoice" USING btree ("salesManagerId");

--
-- Name: Invoice_salesOrderId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Invoice_salesOrderId_idx" ON public."Invoice" USING btree ("salesOrderId");

--
-- Name: Invoice_salesOrderId_live_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Invoice_salesOrderId_live_key" ON public."Invoice" USING btree ("salesOrderId") WHERE (status <> ALL (ARRAY['cancelled'::public."InvoiceStatus", 'cancelledAfterFinalized'::public."InvoiceStatus"]));

--
-- Name: Invoice_status_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Invoice_status_id_idx" ON public."Invoice" USING btree (status, id);

--
-- Name: Invoice_warrantyClaimId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Invoice_warrantyClaimId_idx" ON public."Invoice" USING btree ("warrantyClaimId");

--
-- Name: Invoice_warrantyClaimId_live_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Invoice_warrantyClaimId_live_key" ON public."Invoice" USING btree ("warrantyClaimId") WHERE (status <> ALL (ARRAY['cancelled'::public."InvoiceStatus", 'cancelledAfterFinalized'::public."InvoiceStatus"]));

--
-- Name: Permission_screenCode_permissionCode_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Permission_screenCode_permissionCode_key" ON public."Permission" USING btree ("screenCode", "permissionCode");

--
-- Name: PriceMovement_productId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "PriceMovement_productId_createdAt_idx" ON public."PriceMovement" USING btree ("productId", "createdAt");

--
-- Name: ProductAccessory_accessoryId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProductAccessory_accessoryId_idx" ON public."ProductAccessory" USING btree ("accessoryId");

--
-- Name: ProductAccessory_productId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ProductAccessory_productId_idx" ON public."ProductAccessory" USING btree ("productId");

--
-- Name: ProductAccessory_product_accessory_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProductAccessory_product_accessory_key" ON public."ProductAccessory" USING btree ("productId", "accessoryId") WHERE (NOT "isDeleted");

--
-- Name: Product_categoryId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Product_categoryId_idx" ON public."Product" USING btree ("categoryId");

--
-- Name: Product_changedAtMs_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Product_changedAtMs_idx" ON public."Product" USING btree ("changedAtMs");

--
-- Name: Product_sku_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Product_sku_key" ON public."Product" USING btree (sku);

--
-- Name: Product_sku_trgm_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Product_sku_trgm_idx" ON public."Product" USING gin (sku public.gin_trgm_ops);

--
-- Name: Product_slug_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Product_slug_key" ON public."Product" USING btree (slug) WHERE (NOT "isDeleted");

--
-- Name: Product_title_trgm_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Product_title_trgm_idx" ON public."Product" USING gin (title public.gin_trgm_ops);

--
-- Name: PurchaseOrderItem_productId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "PurchaseOrderItem_productId_idx" ON public."PurchaseOrderItem" USING btree ("productId");

--
-- Name: PurchaseOrderItem_purchaseOrderId_lineNo_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "PurchaseOrderItem_purchaseOrderId_lineNo_idx" ON public."PurchaseOrderItem" USING btree ("purchaseOrderId", "lineNo");

--
-- Name: PurchaseOrder_branchId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "PurchaseOrder_branchId_idx" ON public."PurchaseOrder" USING btree ("branchId");

--
-- Name: PurchaseOrder_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "PurchaseOrder_createdAt_idx" ON public."PurchaseOrder" USING btree ("createdAt");

--
-- Name: PurchaseOrder_internalRequisitionId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "PurchaseOrder_internalRequisitionId_key" ON public."PurchaseOrder" USING btree ("internalRequisitionId");

--
-- Name: PurchaseOrder_purchaseOrderNumber_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "PurchaseOrder_purchaseOrderNumber_key" ON public."PurchaseOrder" USING btree ("purchaseOrderNumber");

--
-- Name: PurchaseOrder_purchaseOrderNumber_trgm_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "PurchaseOrder_purchaseOrderNumber_trgm_idx" ON public."PurchaseOrder" USING gin ("purchaseOrderNumber" public.gin_trgm_ops);

--
-- Name: PurchaseOrder_status_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "PurchaseOrder_status_id_idx" ON public."PurchaseOrder" USING btree (status, id);

--
-- Name: PurchaseOrder_supplierId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "PurchaseOrder_supplierId_idx" ON public."PurchaseOrder" USING btree ("supplierId");

--
-- Name: QuotationItem_productId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "QuotationItem_productId_idx" ON public."QuotationItem" USING btree ("productId");

--
-- Name: QuotationItem_quotationId_lineNo_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "QuotationItem_quotationId_lineNo_idx" ON public."QuotationItem" USING btree ("quotationId", "lineNo");

--
-- Name: Quotation_branchId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Quotation_branchId_idx" ON public."Quotation" USING btree ("branchId");

--
-- Name: Quotation_confirmedById_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Quotation_confirmedById_idx" ON public."Quotation" USING btree ("confirmedById");

--
-- Name: Quotation_customerId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Quotation_customerId_idx" ON public."Quotation" USING btree ("customerId");

--
-- Name: Quotation_quotationDate_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Quotation_quotationDate_idx" ON public."Quotation" USING btree ("quotationDate");

--
-- Name: Quotation_quotationNumber_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Quotation_quotationNumber_key" ON public."Quotation" USING btree ("quotationNumber");

--
-- Name: Quotation_quotationNumber_trgm_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Quotation_quotationNumber_trgm_idx" ON public."Quotation" USING gin ("quotationNumber" public.gin_trgm_ops);

--
-- Name: Quotation_salesManagerId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Quotation_salesManagerId_idx" ON public."Quotation" USING btree ("salesManagerId");

--
-- Name: Quotation_salesOrderId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Quotation_salesOrderId_key" ON public."Quotation" USING btree ("salesOrderId");

--
-- Name: Quotation_status_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Quotation_status_id_idx" ON public."Quotation" USING btree (status, id);

--
-- Name: RepairJobEvent_repairId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "RepairJobEvent_repairId_idx" ON public."RepairJobEvent" USING btree ("repairId");

--
-- Name: RepairJobEvent_repairReceivedNoteId_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "RepairJobEvent_repairReceivedNoteId_id_idx" ON public."RepairJobEvent" USING btree ("repairReceivedNoteId", id);

--
-- Name: RepairPart_productId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "RepairPart_productId_idx" ON public."RepairPart" USING btree ("productId");

--
-- Name: RepairPart_product_live_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "RepairPart_product_live_key" ON public."RepairPart" USING btree ("repairId", "productId") WHERE (NOT "isDeleted");

--
-- Name: RepairPart_repairId_lineNo_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "RepairPart_repairId_lineNo_idx" ON public."RepairPart" USING btree ("repairId", "lineNo");

--
-- Name: RepairPart_warehouseId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "RepairPart_warehouseId_idx" ON public."RepairPart" USING btree ("warehouseId");

--
-- Name: RepairReceivedNoteItem_productId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "RepairReceivedNoteItem_productId_idx" ON public."RepairReceivedNoteItem" USING btree ("productId");

--
-- Name: RepairReceivedNoteItem_repairReceivedNoteId_lineNo_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "RepairReceivedNoteItem_repairReceivedNoteId_lineNo_idx" ON public."RepairReceivedNoteItem" USING btree ("repairReceivedNoteId", "lineNo");

--
-- Name: RepairReceivedNoteItem_serialItemId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "RepairReceivedNoteItem_serialItemId_idx" ON public."RepairReceivedNoteItem" USING btree ("serialItemId");

--
-- Name: RepairReceivedNote_branchId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "RepairReceivedNote_branchId_idx" ON public."RepairReceivedNote" USING btree ("branchId");

--
-- Name: RepairReceivedNote_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "RepairReceivedNote_createdAt_idx" ON public."RepairReceivedNote" USING btree ("createdAt");

--
-- Name: RepairReceivedNote_customerId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "RepairReceivedNote_customerId_idx" ON public."RepairReceivedNote" USING btree ("customerId");

--
-- Name: RepairReceivedNote_oldInvoiceId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "RepairReceivedNote_oldInvoiceId_idx" ON public."RepairReceivedNote" USING btree ("oldInvoiceId");

--
-- Name: RepairReceivedNote_receivedById_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "RepairReceivedNote_receivedById_idx" ON public."RepairReceivedNote" USING btree ("receivedById");

--
-- Name: RepairReceivedNote_repairReceivedNoteNumber_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "RepairReceivedNote_repairReceivedNoteNumber_key" ON public."RepairReceivedNote" USING btree ("repairReceivedNoteNumber");

--
-- Name: RepairReceivedNote_repairReceivedNoteNumber_trgm_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "RepairReceivedNote_repairReceivedNoteNumber_trgm_idx" ON public."RepairReceivedNote" USING gin ("repairReceivedNoteNumber" public.gin_trgm_ops);

--
-- Name: RepairReceivedNote_status_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "RepairReceivedNote_status_id_idx" ON public."RepairReceivedNote" USING btree (status, id);

--
-- Name: RepairSerialItem_productId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "RepairSerialItem_productId_idx" ON public."RepairSerialItem" USING btree ("productId");

--
-- Name: RepairSerialItem_repairId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "RepairSerialItem_repairId_idx" ON public."RepairSerialItem" USING btree ("repairId");

--
-- Name: RepairSerialItem_serialItemId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "RepairSerialItem_serialItemId_idx" ON public."RepairSerialItem" USING btree ("serialItemId");

--
-- Name: RepairSerialItem_serialItemId_live_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "RepairSerialItem_serialItemId_live_key" ON public."RepairSerialItem" USING btree ("serialItemId") WHERE (("releasedAt" IS NULL) AND (NOT "isDeleted"));

--
-- Name: Repair_branchId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Repair_branchId_idx" ON public."Repair" USING btree ("branchId");

--
-- Name: Repair_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Repair_createdAt_idx" ON public."Repair" USING btree ("createdAt");

--
-- Name: Repair_repairNumber_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Repair_repairNumber_key" ON public."Repair" USING btree ("repairNumber");

--
-- Name: Repair_repairNumber_trgm_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Repair_repairNumber_trgm_idx" ON public."Repair" USING gin ("repairNumber" public.gin_trgm_ops);

--
-- Name: Repair_repairReceivedNoteId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Repair_repairReceivedNoteId_key" ON public."Repair" USING btree ("repairReceivedNoteId");

--
-- Name: Repair_status_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Repair_status_id_idx" ON public."Repair" USING btree (status, id);

--
-- Name: Repair_technicianId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Repair_technicianId_idx" ON public."Repair" USING btree ("technicianId");

--
-- Name: RolePermission_permissionId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "RolePermission_permissionId_idx" ON public."RolePermission" USING btree ("permissionId");

--
-- Name: Role_name_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Role_name_key" ON public."Role" USING btree (lower(name)) WHERE (NOT "isDeleted");

--
-- Name: Role_one_system_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Role_one_system_key" ON public."Role" USING btree ("isSystem") WHERE "isSystem";

--
-- Name: Role_parentRoleId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Role_parentRoleId_idx" ON public."Role" USING btree ("parentRoleId");

--
-- Name: SalesOrder_branchId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "SalesOrder_branchId_idx" ON public."SalesOrder" USING btree ("branchId");

--
-- Name: SalesOrder_orderNumber_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "SalesOrder_orderNumber_key" ON public."SalesOrder" USING btree ("orderNumber");

--
-- Name: SalesOrder_orderNumber_trgm_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "SalesOrder_orderNumber_trgm_idx" ON public."SalesOrder" USING gin ("orderNumber" public.gin_trgm_ops);

--
-- Name: SerialItemAccessory_accessoryId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "SerialItemAccessory_accessoryId_idx" ON public."SerialItemAccessory" USING btree ("accessoryId");

--
-- Name: SerialItemAccessory_serialItemId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "SerialItemAccessory_serialItemId_idx" ON public."SerialItemAccessory" USING btree ("serialItemId");

--
-- Name: SerialItemAccessory_serialNumber_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "SerialItemAccessory_serialNumber_key" ON public."SerialItemAccessory" USING btree (upper("serialNumber")) WHERE (NOT "isDeleted");

--
-- Name: SerialItemAccessory_serialNumber_trgm_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "SerialItemAccessory_serialNumber_trgm_idx" ON public."SerialItemAccessory" USING gin ("serialNumber" public.gin_trgm_ops);

--
-- Name: SerialItemMovement_goodsReceivedNoteDeliveryId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "SerialItemMovement_goodsReceivedNoteDeliveryId_idx" ON public."SerialItemMovement" USING btree ("goodsReceivedNoteDeliveryId");

--
-- Name: SerialItemMovement_invoiceId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "SerialItemMovement_invoiceId_idx" ON public."SerialItemMovement" USING btree ("invoiceId");

--
-- Name: SerialItemMovement_serialItemId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "SerialItemMovement_serialItemId_createdAt_idx" ON public."SerialItemMovement" USING btree ("serialItemId", "createdAt");

--
-- Name: SerialItemMovement_stockTransferId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "SerialItemMovement_stockTransferId_idx" ON public."SerialItemMovement" USING btree ("stockTransferId");

--
-- Name: SerialItem_goodsReceivedNoteDeliveryId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "SerialItem_goodsReceivedNoteDeliveryId_idx" ON public."SerialItem" USING btree ("goodsReceivedNoteDeliveryId");

--
-- Name: SerialItem_invoiceId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "SerialItem_invoiceId_idx" ON public."SerialItem" USING btree ("invoiceId");

--
-- Name: SerialItem_palletNumber_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "SerialItem_palletNumber_idx" ON public."SerialItem" USING btree ("palletNumber");

--
-- Name: SerialItem_palletNumber_trgm_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "SerialItem_palletNumber_trgm_idx" ON public."SerialItem" USING gin ("palletNumber" public.gin_trgm_ops);

--
-- Name: SerialItem_productId_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "SerialItem_productId_status_idx" ON public."SerialItem" USING btree ("productId", status);

--
-- Name: SerialItem_serialNumber_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "SerialItem_serialNumber_key" ON public."SerialItem" USING btree (upper("serialNumber")) WHERE (NOT "isDeleted");

--
-- Name: SerialItem_serialNumber_trgm_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "SerialItem_serialNumber_trgm_idx" ON public."SerialItem" USING gin ("serialNumber" public.gin_trgm_ops);

--
-- Name: SerialItem_warehouseId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "SerialItem_warehouseId_idx" ON public."SerialItem" USING btree ("warehouseId");

--
-- Name: Session_expiresAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Session_expiresAt_idx" ON public."Session" USING btree ("expiresAt");

--
-- Name: Session_userId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Session_userId_idx" ON public."Session" USING btree ("userId");

--
-- Name: StockLevel_warehouseId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "StockLevel_warehouseId_idx" ON public."StockLevel" USING btree ("warehouseId");

--
-- Name: StockMovement_goodsReceivedNoteId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "StockMovement_goodsReceivedNoteId_idx" ON public."StockMovement" USING btree ("goodsReceivedNoteId");

--
-- Name: StockMovement_invoiceId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "StockMovement_invoiceId_idx" ON public."StockMovement" USING btree ("invoiceId");

--
-- Name: StockMovement_productId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "StockMovement_productId_createdAt_idx" ON public."StockMovement" USING btree ("productId", "createdAt");

--
-- Name: StockMovement_stockTransferId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "StockMovement_stockTransferId_idx" ON public."StockMovement" USING btree ("stockTransferId");

--
-- Name: StockMovement_warehouseId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "StockMovement_warehouseId_idx" ON public."StockMovement" USING btree ("warehouseId");

--
-- Name: StockTransferItem_invoiceId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "StockTransferItem_invoiceId_idx" ON public."StockTransferItem" USING btree ("invoiceId");

--
-- Name: StockTransferItem_line_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "StockTransferItem_line_key" ON public."StockTransferItem" USING btree ("stockTransferId", "productId", COALESCE("invoiceId", 0)) WHERE (NOT "isDeleted");

--
-- Name: StockTransferItem_productId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "StockTransferItem_productId_idx" ON public."StockTransferItem" USING btree ("productId");

--
-- Name: StockTransferItem_stockTransferId_lineNo_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "StockTransferItem_stockTransferId_lineNo_idx" ON public."StockTransferItem" USING btree ("stockTransferId", "lineNo");

--
-- Name: StockTransferReceiptItem_receiptId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "StockTransferReceiptItem_receiptId_idx" ON public."StockTransferReceiptItem" USING btree ("receiptId");

--
-- Name: StockTransferReceiptItem_stockTransferItemId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "StockTransferReceiptItem_stockTransferItemId_idx" ON public."StockTransferReceiptItem" USING btree ("stockTransferItemId");

--
-- Name: StockTransferReceipt_stockTransferId_receiptNo_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "StockTransferReceipt_stockTransferId_receiptNo_key" ON public."StockTransferReceipt" USING btree ("stockTransferId", "receiptNo");

--
-- Name: StockTransferSerialItem_receiptId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "StockTransferSerialItem_receiptId_idx" ON public."StockTransferSerialItem" USING btree ("receiptId");

--
-- Name: StockTransferSerialItem_serialItemId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "StockTransferSerialItem_serialItemId_idx" ON public."StockTransferSerialItem" USING btree ("serialItemId");

--
-- Name: StockTransferSerialItem_shipmentId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "StockTransferSerialItem_shipmentId_idx" ON public."StockTransferSerialItem" USING btree ("shipmentId");

--
-- Name: StockTransferSerialItem_stockTransferItemId_serialItemId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "StockTransferSerialItem_stockTransferItemId_serialItemId_key" ON public."StockTransferSerialItem" USING btree ("stockTransferItemId", "serialItemId");

--
-- Name: StockTransferShipmentItem_shipmentId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "StockTransferShipmentItem_shipmentId_idx" ON public."StockTransferShipmentItem" USING btree ("shipmentId");

--
-- Name: StockTransferShipmentItem_stockTransferItemId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "StockTransferShipmentItem_stockTransferItemId_idx" ON public."StockTransferShipmentItem" USING btree ("stockTransferItemId");

--
-- Name: StockTransferShipment_stockTransferId_shipmentNo_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "StockTransferShipment_stockTransferId_shipmentNo_key" ON public."StockTransferShipment" USING btree ("stockTransferId", "shipmentNo");

--
-- Name: StockTransfer_branchId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "StockTransfer_branchId_idx" ON public."StockTransfer" USING btree ("branchId");

--
-- Name: StockTransfer_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "StockTransfer_createdAt_idx" ON public."StockTransfer" USING btree ("createdAt");

--
-- Name: StockTransfer_fromWarehouseId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "StockTransfer_fromWarehouseId_idx" ON public."StockTransfer" USING btree ("fromWarehouseId");

--
-- Name: StockTransfer_status_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "StockTransfer_status_id_idx" ON public."StockTransfer" USING btree (status, id);

--
-- Name: StockTransfer_stockTransferNumber_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "StockTransfer_stockTransferNumber_key" ON public."StockTransfer" USING btree ("stockTransferNumber");

--
-- Name: StockTransfer_stockTransferNumber_trgm_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "StockTransfer_stockTransferNumber_trgm_idx" ON public."StockTransfer" USING gin ("stockTransferNumber" public.gin_trgm_ops);

--
-- Name: StockTransfer_toWarehouseId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "StockTransfer_toWarehouseId_idx" ON public."StockTransfer" USING btree ("toWarehouseId");

--
-- Name: Supplier_changedAtMs_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Supplier_changedAtMs_idx" ON public."Supplier" USING btree ("changedAtMs");

--
-- Name: Supplier_code_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Supplier_code_idx" ON public."Supplier" USING btree (code);

--
-- Name: Supplier_code_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Supplier_code_key" ON public."Supplier" USING btree (upper(code)) WHERE (NOT "isDeleted");

--
-- Name: Supplier_email_trgm_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Supplier_email_trgm_idx" ON public."Supplier" USING gin (email public.gin_trgm_ops);

--
-- Name: Supplier_name_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Supplier_name_idx" ON public."Supplier" USING btree (name);

--
-- Name: Supplier_name_trgm_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Supplier_name_trgm_idx" ON public."Supplier" USING gin (name public.gin_trgm_ops);

--
-- Name: Supplier_phones_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Supplier_phones_idx" ON public."Supplier" USING gin (phones);

--
-- Name: Supplier_vatNumber_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Supplier_vatNumber_idx" ON public."Supplier" USING btree ("vatNumber");

--
-- Name: TroubleshootEvent_troubleshootId_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "TroubleshootEvent_troubleshootId_id_idx" ON public."TroubleshootEvent" USING btree ("troubleshootId", id);

--
-- Name: Troubleshoot_branchId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Troubleshoot_branchId_idx" ON public."Troubleshoot" USING btree ("branchId");

--
-- Name: Troubleshoot_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Troubleshoot_createdAt_idx" ON public."Troubleshoot" USING btree ("createdAt");

--
-- Name: Troubleshoot_customerId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Troubleshoot_customerId_idx" ON public."Troubleshoot" USING btree ("customerId");

--
-- Name: Troubleshoot_oldInvoiceId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Troubleshoot_oldInvoiceId_idx" ON public."Troubleshoot" USING btree ("oldInvoiceId");

--
-- Name: Troubleshoot_productId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Troubleshoot_productId_idx" ON public."Troubleshoot" USING btree ("productId");

--
-- Name: Troubleshoot_serialItemId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Troubleshoot_serialItemId_idx" ON public."Troubleshoot" USING btree ("serialItemId");

--
-- Name: Troubleshoot_status_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Troubleshoot_status_id_idx" ON public."Troubleshoot" USING btree (status, id);

--
-- Name: Troubleshoot_troubleshootNumber_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Troubleshoot_troubleshootNumber_key" ON public."Troubleshoot" USING btree ("troubleshootNumber");

--
-- Name: Troubleshoot_troubleshootNumber_trgm_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Troubleshoot_troubleshootNumber_trgm_idx" ON public."Troubleshoot" USING gin ("troubleshootNumber" public.gin_trgm_ops);

--
-- Name: UserDropdownRole_roleId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "UserDropdownRole_roleId_idx" ON public."UserDropdownRole" USING btree ("roleId");

--
-- Name: UserDropdownUser_userId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "UserDropdownUser_userId_idx" ON public."UserDropdownUser" USING btree ("userId");

--
-- Name: User_branchId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "User_branchId_idx" ON public."User" USING btree ("branchId");

--
-- Name: User_email_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "User_email_key" ON public."User" USING btree (email);

--
-- Name: User_roleId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "User_roleId_idx" ON public."User" USING btree ("roleId");

--
-- Name: Warehouse_name_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Warehouse_name_key" ON public."Warehouse" USING btree (name);

--
-- Name: Accessory Accessory_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "Accessory_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."Accessory" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: ApprovalRule ApprovalRule_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "ApprovalRule_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."ApprovalRule" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: Approval Approval_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "Approval_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."Approval" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: Branch Branch_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "Branch_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."Branch" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: Category Category_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "Category_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."Category" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: CostMovement CostMovement_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "CostMovement_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."CostMovement" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: Customer Customer_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "Customer_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."Customer" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: Customer Customer_notify_customer_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "Customer_notify_customer_change" AFTER INSERT OR UPDATE ON public."Customer" FOR EACH ROW EXECUTE FUNCTION public.notify_document_change('customer_change');

--
-- Name: Customer Customer_set_changed_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "Customer_set_changed_at" BEFORE INSERT OR UPDATE ON public."Customer" FOR EACH ROW EXECUTE FUNCTION public.set_changed_at();

--
-- Name: DeliveryNote DeliveryNote_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "DeliveryNote_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."DeliveryNote" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: DeliveryNote DeliveryNote_notify_delivery_note_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "DeliveryNote_notify_delivery_note_change" AFTER INSERT OR UPDATE ON public."DeliveryNote" FOR EACH ROW EXECUTE FUNCTION public.notify_document_change('delivery_note_change');

--
-- Name: GoodsReceivedNoteDeliveryItem GoodsReceivedNoteDeliveryItem_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "GoodsReceivedNoteDeliveryItem_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."GoodsReceivedNoteDeliveryItem" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: GoodsReceivedNoteDelivery GoodsReceivedNoteDelivery_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "GoodsReceivedNoteDelivery_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."GoodsReceivedNoteDelivery" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: GoodsReceivedNoteDelivery GoodsReceivedNoteDelivery_notify_goods_received_note_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "GoodsReceivedNoteDelivery_notify_goods_received_note_change" AFTER INSERT OR UPDATE ON public."GoodsReceivedNoteDelivery" FOR EACH ROW EXECUTE FUNCTION public.notify_goods_received_note_delivery_change();

--
-- Name: GoodsReceivedNoteItem GoodsReceivedNoteItem_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "GoodsReceivedNoteItem_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."GoodsReceivedNoteItem" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: GoodsReceivedNote GoodsReceivedNote_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "GoodsReceivedNote_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."GoodsReceivedNote" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: GoodsReceivedNote GoodsReceivedNote_notify_goods_received_note_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "GoodsReceivedNote_notify_goods_received_note_change" AFTER INSERT OR UPDATE ON public."GoodsReceivedNote" FOR EACH ROW EXECUTE FUNCTION public.notify_document_change('goods_received_note_change');

--
-- Name: InternalRequisitionItem InternalRequisitionItem_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "InternalRequisitionItem_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."InternalRequisitionItem" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: InternalRequisition InternalRequisition_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "InternalRequisition_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."InternalRequisition" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: InternalRequisition InternalRequisition_notify_internal_requisition_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "InternalRequisition_notify_internal_requisition_change" AFTER INSERT OR UPDATE ON public."InternalRequisition" FOR EACH ROW EXECUTE FUNCTION public.notify_document_change('internal_requisition_change');

--
-- Name: InvoiceItem InvoiceItem_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "InvoiceItem_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."InvoiceItem" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: InvoiceItem InvoiceItem_revenue_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "InvoiceItem_revenue_guard" BEFORE UPDATE ON public."InvoiceItem" FOR EACH ROW EXECUTE FUNCTION public.invoice_item_revenue_guard();

--
-- Name: InvoiceSerialItem InvoiceSerialItem_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "InvoiceSerialItem_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."InvoiceSerialItem" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: Invoice Invoice_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "Invoice_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."Invoice" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: Invoice Invoice_notify_invoice_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "Invoice_notify_invoice_change" AFTER INSERT OR UPDATE ON public."Invoice" FOR EACH ROW EXECUTE FUNCTION public.notify_invoice_change();

--
-- Name: Invoice Invoice_notify_repair_invoice_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "Invoice_notify_repair_invoice_change" AFTER INSERT OR UPDATE ON public."Invoice" FOR EACH ROW WHEN ((new."repairId" IS NOT NULL)) EXECUTE FUNCTION public.notify_document_change('repair_invoice_change');

--
-- Name: Invoice Invoice_notify_warranty_invoice_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "Invoice_notify_warranty_invoice_change" AFTER INSERT OR UPDATE ON public."Invoice" FOR EACH ROW WHEN ((new."warrantyClaimId" IS NOT NULL)) EXECUTE FUNCTION public.notify_document_change('warranty_invoice_change');

--
-- Name: Invoice Invoice_revenue_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "Invoice_revenue_guard" BEFORE UPDATE ON public."Invoice" FOR EACH ROW EXECUTE FUNCTION public.invoice_revenue_guard();

--
-- Name: NumberSequence NumberSequence_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "NumberSequence_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."NumberSequence" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: Permission Permission_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "Permission_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."Permission" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: PriceMovement PriceMovement_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "PriceMovement_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."PriceMovement" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: ProductAccessory ProductAccessory_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "ProductAccessory_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."ProductAccessory" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: Product Product_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "Product_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."Product" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: Product Product_notify_product_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "Product_notify_product_change" AFTER UPDATE ON public."Product" FOR EACH ROW WHEN (((((((((to_jsonb(old.*) - 'stockAvailable'::text) - 'stockCommitted'::text) - 'stockInTransit'::text) - 'stockVersion'::text) - 'modifiedBy'::text) - 'modifiedAt'::text) - 'changedAtMs'::text) IS DISTINCT FROM (((((((to_jsonb(new.*) - 'stockAvailable'::text) - 'stockCommitted'::text) - 'stockInTransit'::text) - 'stockVersion'::text) - 'modifiedBy'::text) - 'modifiedAt'::text) - 'changedAtMs'::text))) EXECUTE FUNCTION public.notify_document_change('product_change');

--
-- Name: Product Product_notify_product_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "Product_notify_product_insert" AFTER INSERT ON public."Product" FOR EACH ROW EXECUTE FUNCTION public.notify_document_change('product_change');

--
-- Name: Product Product_notify_stock_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "Product_notify_stock_change" AFTER UPDATE ON public."Product" FOR EACH ROW WHEN ((old."stockVersion" IS DISTINCT FROM new."stockVersion")) EXECUTE FUNCTION public.notify_stock_change();

--
-- Name: Product Product_set_changed_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "Product_set_changed_at" BEFORE INSERT OR UPDATE ON public."Product" FOR EACH ROW EXECUTE FUNCTION public.set_changed_at();

--
-- Name: Product Product_set_stock_version; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "Product_set_stock_version" BEFORE UPDATE OF "stockAvailable", "stockCommitted", "stockInTransit" ON public."Product" FOR EACH ROW WHEN ((((old."stockAvailable" IS DISTINCT FROM new."stockAvailable") OR (old."stockCommitted" IS DISTINCT FROM new."stockCommitted")) OR (old."stockInTransit" IS DISTINCT FROM new."stockInTransit"))) EXECUTE FUNCTION public.set_stock_version();

--
-- Name: PurchaseOrderItem PurchaseOrderItem_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "PurchaseOrderItem_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."PurchaseOrderItem" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: PurchaseOrder PurchaseOrder_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "PurchaseOrder_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."PurchaseOrder" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: PurchaseOrder PurchaseOrder_notify_purchase_order_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "PurchaseOrder_notify_purchase_order_change" AFTER INSERT OR UPDATE ON public."PurchaseOrder" FOR EACH ROW EXECUTE FUNCTION public.notify_document_change('purchase_order_change');

--
-- Name: QuotationItem QuotationItem_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "QuotationItem_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."QuotationItem" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: Quotation Quotation_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "Quotation_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."Quotation" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: Quotation Quotation_notify_quotation_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "Quotation_notify_quotation_change" AFTER INSERT OR UPDATE ON public."Quotation" FOR EACH ROW EXECUTE FUNCTION public.notify_quotation_change();

--
-- Name: RepairJobEvent RepairJobEvent_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "RepairJobEvent_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."RepairJobEvent" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: RepairPart RepairPart_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "RepairPart_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."RepairPart" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: RepairReceivedNoteItem RepairReceivedNoteItem_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "RepairReceivedNoteItem_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."RepairReceivedNoteItem" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: RepairReceivedNote RepairReceivedNote_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "RepairReceivedNote_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."RepairReceivedNote" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: RepairReceivedNote RepairReceivedNote_notify_repair_received_note_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "RepairReceivedNote_notify_repair_received_note_change" AFTER INSERT OR UPDATE ON public."RepairReceivedNote" FOR EACH ROW EXECUTE FUNCTION public.notify_document_change('repair_received_note_change');

--
-- Name: RepairSerialItem RepairSerialItem_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "RepairSerialItem_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."RepairSerialItem" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: Repair Repair_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "Repair_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."Repair" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: Repair Repair_notify_repair_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "Repair_notify_repair_change" AFTER INSERT OR UPDATE ON public."Repair" FOR EACH ROW EXECUTE FUNCTION public.notify_document_change('repair_change');

--
-- Name: RolePermission RolePermission_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "RolePermission_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."RolePermission" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: Role Role_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "Role_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."Role" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: SalesOrder SalesOrder_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "SalesOrder_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."SalesOrder" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: SerialItemAccessory SerialItemAccessory_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "SerialItemAccessory_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."SerialItemAccessory" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: SerialItemMovement SerialItemMovement_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "SerialItemMovement_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."SerialItemMovement" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: SerialItem SerialItem_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "SerialItem_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."SerialItem" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: Session Session_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "Session_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."Session" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: Setting Setting_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "Setting_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."Setting" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: StockLevel StockLevel_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "StockLevel_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."StockLevel" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: StockMovement StockMovement_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "StockMovement_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."StockMovement" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: StockTransferItem StockTransferItem_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "StockTransferItem_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."StockTransferItem" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: StockTransferReceiptItem StockTransferReceiptItem_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "StockTransferReceiptItem_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."StockTransferReceiptItem" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: StockTransferReceipt StockTransferReceipt_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "StockTransferReceipt_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."StockTransferReceipt" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: StockTransferReceipt StockTransferReceipt_notify_stock_transfer_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "StockTransferReceipt_notify_stock_transfer_change" AFTER INSERT OR UPDATE ON public."StockTransferReceipt" FOR EACH ROW EXECUTE FUNCTION public.notify_stock_transfer_part_change();

--
-- Name: StockTransferSerialItem StockTransferSerialItem_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "StockTransferSerialItem_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."StockTransferSerialItem" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: StockTransferShipmentItem StockTransferShipmentItem_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "StockTransferShipmentItem_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."StockTransferShipmentItem" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: StockTransferShipment StockTransferShipment_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "StockTransferShipment_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."StockTransferShipment" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: StockTransferShipment StockTransferShipment_notify_stock_transfer_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "StockTransferShipment_notify_stock_transfer_change" AFTER INSERT OR UPDATE ON public."StockTransferShipment" FOR EACH ROW EXECUTE FUNCTION public.notify_stock_transfer_part_change();

--
-- Name: StockTransfer StockTransfer_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "StockTransfer_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."StockTransfer" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: StockTransfer StockTransfer_notify_stock_transfer_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "StockTransfer_notify_stock_transfer_change" AFTER INSERT OR UPDATE ON public."StockTransfer" FOR EACH ROW EXECUTE FUNCTION public.notify_document_change('stock_transfer_change');

--
-- Name: Supplier Supplier_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "Supplier_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."Supplier" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: Supplier Supplier_notify_supplier_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "Supplier_notify_supplier_change" AFTER INSERT OR UPDATE ON public."Supplier" FOR EACH ROW EXECUTE FUNCTION public.notify_document_change('supplier_change');

--
-- Name: Supplier Supplier_set_changed_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "Supplier_set_changed_at" BEFORE INSERT OR UPDATE ON public."Supplier" FOR EACH ROW EXECUTE FUNCTION public.set_changed_at();

--
-- Name: TroubleshootEvent TroubleshootEvent_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "TroubleshootEvent_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."TroubleshootEvent" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: Troubleshoot Troubleshoot_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "Troubleshoot_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."Troubleshoot" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: Troubleshoot Troubleshoot_notify_troubleshoot_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "Troubleshoot_notify_troubleshoot_change" AFTER INSERT OR UPDATE ON public."Troubleshoot" FOR EACH ROW EXECUTE FUNCTION public.notify_document_change('troubleshoot_change');

--
-- Name: UserDropdownRole UserDropdownRole_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "UserDropdownRole_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."UserDropdownRole" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: UserDropdownUser UserDropdownUser_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "UserDropdownUser_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."UserDropdownUser" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: UserDropdown UserDropdown_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "UserDropdown_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."UserDropdown" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: User User_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "User_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."User" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: Warehouse Warehouse_notify_change; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER "Warehouse_notify_change" AFTER INSERT OR DELETE OR UPDATE OR TRUNCATE ON public."Warehouse" FOR EACH STATEMENT EXECUTE FUNCTION public.notify_change();

--
-- Name: Accessory Accessory_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Accessory"
    ADD CONSTRAINT "Accessory_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: Accessory Accessory_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Accessory"
    ADD CONSTRAINT "Accessory_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: Accessory Accessory_productId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Accessory"
    ADD CONSTRAINT "Accessory_productId_fkey" FOREIGN KEY ("productId") REFERENCES public."Product"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: ApprovalRule ApprovalRule_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ApprovalRule"
    ADD CONSTRAINT "ApprovalRule_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: ApprovalRule ApprovalRule_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ApprovalRule"
    ADD CONSTRAINT "ApprovalRule_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: Approval Approval_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Approval"
    ADD CONSTRAINT "Approval_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: Approval Approval_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Approval"
    ADD CONSTRAINT "Approval_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: Branch Branch_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Branch"
    ADD CONSTRAINT "Branch_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: Branch Branch_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Branch"
    ADD CONSTRAINT "Branch_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: Category Category_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Category"
    ADD CONSTRAINT "Category_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: Category Category_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Category"
    ADD CONSTRAINT "Category_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: CostMovement CostMovement_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."CostMovement"
    ADD CONSTRAINT "CostMovement_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: CostMovement CostMovement_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."CostMovement"
    ADD CONSTRAINT "CostMovement_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: CostMovement CostMovement_productId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."CostMovement"
    ADD CONSTRAINT "CostMovement_productId_fkey" FOREIGN KEY ("productId") REFERENCES public."Product"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: Customer Customer_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Customer"
    ADD CONSTRAINT "Customer_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: Customer Customer_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Customer"
    ADD CONSTRAINT "Customer_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: Customer Customer_salesPersonId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Customer"
    ADD CONSTRAINT "Customer_salesPersonId_fkey" FOREIGN KEY ("salesPersonId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: DeliveryNote DeliveryNote_branchId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DeliveryNote"
    ADD CONSTRAINT "DeliveryNote_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES public."Branch"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: DeliveryNote DeliveryNote_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DeliveryNote"
    ADD CONSTRAINT "DeliveryNote_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: DeliveryNote DeliveryNote_invoiceId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DeliveryNote"
    ADD CONSTRAINT "DeliveryNote_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES public."Invoice"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: DeliveryNote DeliveryNote_itemIssuerId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DeliveryNote"
    ADD CONSTRAINT "DeliveryNote_itemIssuerId_fkey" FOREIGN KEY ("itemIssuerId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: DeliveryNote DeliveryNote_itemVerifierId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DeliveryNote"
    ADD CONSTRAINT "DeliveryNote_itemVerifierId_fkey" FOREIGN KEY ("itemVerifierId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: DeliveryNote DeliveryNote_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DeliveryNote"
    ADD CONSTRAINT "DeliveryNote_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: DeliveryNote DeliveryNote_warehouseId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DeliveryNote"
    ADD CONSTRAINT "DeliveryNote_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES public."Warehouse"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: GoodsReceivedNoteDeliveryItem GoodsReceivedNoteDeliveryItem_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."GoodsReceivedNoteDeliveryItem"
    ADD CONSTRAINT "GoodsReceivedNoteDeliveryItem_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: GoodsReceivedNoteDeliveryItem GoodsReceivedNoteDeliveryItem_deliveryId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."GoodsReceivedNoteDeliveryItem"
    ADD CONSTRAINT "GoodsReceivedNoteDeliveryItem_deliveryId_fkey" FOREIGN KEY ("deliveryId") REFERENCES public."GoodsReceivedNoteDelivery"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: GoodsReceivedNoteDeliveryItem GoodsReceivedNoteDeliveryItem_goodsReceivedNoteItemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."GoodsReceivedNoteDeliveryItem"
    ADD CONSTRAINT "GoodsReceivedNoteDeliveryItem_goodsReceivedNoteItemId_fkey" FOREIGN KEY ("goodsReceivedNoteItemId") REFERENCES public."GoodsReceivedNoteItem"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: GoodsReceivedNoteDeliveryItem GoodsReceivedNoteDeliveryItem_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."GoodsReceivedNoteDeliveryItem"
    ADD CONSTRAINT "GoodsReceivedNoteDeliveryItem_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: GoodsReceivedNoteDeliveryItem GoodsReceivedNoteDeliveryItem_productId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."GoodsReceivedNoteDeliveryItem"
    ADD CONSTRAINT "GoodsReceivedNoteDeliveryItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES public."Product"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: GoodsReceivedNoteDelivery GoodsReceivedNoteDelivery_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."GoodsReceivedNoteDelivery"
    ADD CONSTRAINT "GoodsReceivedNoteDelivery_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: GoodsReceivedNoteDelivery GoodsReceivedNoteDelivery_goodsReceivedNoteId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."GoodsReceivedNoteDelivery"
    ADD CONSTRAINT "GoodsReceivedNoteDelivery_goodsReceivedNoteId_fkey" FOREIGN KEY ("goodsReceivedNoteId") REFERENCES public."GoodsReceivedNote"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: GoodsReceivedNoteDelivery GoodsReceivedNoteDelivery_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."GoodsReceivedNoteDelivery"
    ADD CONSTRAINT "GoodsReceivedNoteDelivery_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: GoodsReceivedNoteDelivery GoodsReceivedNoteDelivery_warehouseId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."GoodsReceivedNoteDelivery"
    ADD CONSTRAINT "GoodsReceivedNoteDelivery_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES public."Warehouse"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: GoodsReceivedNoteItem GoodsReceivedNoteItem_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."GoodsReceivedNoteItem"
    ADD CONSTRAINT "GoodsReceivedNoteItem_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: GoodsReceivedNoteItem GoodsReceivedNoteItem_goodsReceivedNoteId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."GoodsReceivedNoteItem"
    ADD CONSTRAINT "GoodsReceivedNoteItem_goodsReceivedNoteId_fkey" FOREIGN KEY ("goodsReceivedNoteId") REFERENCES public."GoodsReceivedNote"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: GoodsReceivedNoteItem GoodsReceivedNoteItem_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."GoodsReceivedNoteItem"
    ADD CONSTRAINT "GoodsReceivedNoteItem_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: GoodsReceivedNoteItem GoodsReceivedNoteItem_productId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."GoodsReceivedNoteItem"
    ADD CONSTRAINT "GoodsReceivedNoteItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES public."Product"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: GoodsReceivedNote GoodsReceivedNote_branchId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."GoodsReceivedNote"
    ADD CONSTRAINT "GoodsReceivedNote_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES public."Branch"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: GoodsReceivedNote GoodsReceivedNote_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."GoodsReceivedNote"
    ADD CONSTRAINT "GoodsReceivedNote_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: GoodsReceivedNote GoodsReceivedNote_internalRequisitionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."GoodsReceivedNote"
    ADD CONSTRAINT "GoodsReceivedNote_internalRequisitionId_fkey" FOREIGN KEY ("internalRequisitionId") REFERENCES public."InternalRequisition"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: GoodsReceivedNote GoodsReceivedNote_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."GoodsReceivedNote"
    ADD CONSTRAINT "GoodsReceivedNote_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: GoodsReceivedNote GoodsReceivedNote_supplierId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."GoodsReceivedNote"
    ADD CONSTRAINT "GoodsReceivedNote_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES public."Supplier"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: InternalRequisitionItem InternalRequisitionItem_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."InternalRequisitionItem"
    ADD CONSTRAINT "InternalRequisitionItem_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: InternalRequisitionItem InternalRequisitionItem_internalRequisitionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."InternalRequisitionItem"
    ADD CONSTRAINT "InternalRequisitionItem_internalRequisitionId_fkey" FOREIGN KEY ("internalRequisitionId") REFERENCES public."InternalRequisition"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: InternalRequisitionItem InternalRequisitionItem_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."InternalRequisitionItem"
    ADD CONSTRAINT "InternalRequisitionItem_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: InternalRequisitionItem InternalRequisitionItem_productId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."InternalRequisitionItem"
    ADD CONSTRAINT "InternalRequisitionItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES public."Product"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: InternalRequisition InternalRequisition_branchId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."InternalRequisition"
    ADD CONSTRAINT "InternalRequisition_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES public."Branch"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: InternalRequisition InternalRequisition_cancelledBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."InternalRequisition"
    ADD CONSTRAINT "InternalRequisition_cancelledBy_fkey" FOREIGN KEY ("cancelledBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: InternalRequisition InternalRequisition_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."InternalRequisition"
    ADD CONSTRAINT "InternalRequisition_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: InternalRequisition InternalRequisition_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."InternalRequisition"
    ADD CONSTRAINT "InternalRequisition_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: InternalRequisition InternalRequisition_supplierId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."InternalRequisition"
    ADD CONSTRAINT "InternalRequisition_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES public."Supplier"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: InvoiceItem InvoiceItem_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."InvoiceItem"
    ADD CONSTRAINT "InvoiceItem_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: InvoiceItem InvoiceItem_invoiceId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."InvoiceItem"
    ADD CONSTRAINT "InvoiceItem_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES public."Invoice"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: InvoiceItem InvoiceItem_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."InvoiceItem"
    ADD CONSTRAINT "InvoiceItem_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: InvoiceItem InvoiceItem_productId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."InvoiceItem"
    ADD CONSTRAINT "InvoiceItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES public."Product"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: InvoiceSerialItem InvoiceSerialItem_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."InvoiceSerialItem"
    ADD CONSTRAINT "InvoiceSerialItem_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: InvoiceSerialItem InvoiceSerialItem_invoiceId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."InvoiceSerialItem"
    ADD CONSTRAINT "InvoiceSerialItem_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES public."Invoice"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: InvoiceSerialItem InvoiceSerialItem_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."InvoiceSerialItem"
    ADD CONSTRAINT "InvoiceSerialItem_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: InvoiceSerialItem InvoiceSerialItem_productId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."InvoiceSerialItem"
    ADD CONSTRAINT "InvoiceSerialItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES public."Product"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: InvoiceSerialItem InvoiceSerialItem_serialItemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."InvoiceSerialItem"
    ADD CONSTRAINT "InvoiceSerialItem_serialItemId_fkey" FOREIGN KEY ("serialItemId") REFERENCES public."SerialItem"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: Invoice Invoice_branchId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Invoice"
    ADD CONSTRAINT "Invoice_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES public."Branch"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: Invoice Invoice_cancelledBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Invoice"
    ADD CONSTRAINT "Invoice_cancelledBy_fkey" FOREIGN KEY ("cancelledBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: Invoice Invoice_confirmedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Invoice"
    ADD CONSTRAINT "Invoice_confirmedBy_fkey" FOREIGN KEY ("confirmedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: Invoice Invoice_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Invoice"
    ADD CONSTRAINT "Invoice_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: Invoice Invoice_customerId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Invoice"
    ADD CONSTRAINT "Invoice_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES public."Customer"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: Invoice Invoice_finalizedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Invoice"
    ADD CONSTRAINT "Invoice_finalizedBy_fkey" FOREIGN KEY ("finalizedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: Invoice Invoice_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Invoice"
    ADD CONSTRAINT "Invoice_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: Invoice Invoice_oldInvoiceId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Invoice"
    ADD CONSTRAINT "Invoice_oldInvoiceId_fkey" FOREIGN KEY ("oldInvoiceId") REFERENCES public."Invoice"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: Invoice Invoice_oldSerialItemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Invoice"
    ADD CONSTRAINT "Invoice_oldSerialItemId_fkey" FOREIGN KEY ("oldSerialItemId") REFERENCES public."SerialItem"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: Invoice Invoice_quotationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Invoice"
    ADD CONSTRAINT "Invoice_quotationId_fkey" FOREIGN KEY ("quotationId") REFERENCES public."Quotation"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: Invoice Invoice_repairId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Invoice"
    ADD CONSTRAINT "Invoice_repairId_fkey" FOREIGN KEY ("repairId") REFERENCES public."Repair"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: Invoice Invoice_salesManagerId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Invoice"
    ADD CONSTRAINT "Invoice_salesManagerId_fkey" FOREIGN KEY ("salesManagerId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: Invoice Invoice_salesOrderId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Invoice"
    ADD CONSTRAINT "Invoice_salesOrderId_fkey" FOREIGN KEY ("salesOrderId") REFERENCES public."SalesOrder"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: Invoice Invoice_warrantyClaimId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Invoice"
    ADD CONSTRAINT "Invoice_warrantyClaimId_fkey" FOREIGN KEY ("warrantyClaimId") REFERENCES public."Troubleshoot"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: NumberSequence NumberSequence_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."NumberSequence"
    ADD CONSTRAINT "NumberSequence_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: NumberSequence NumberSequence_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."NumberSequence"
    ADD CONSTRAINT "NumberSequence_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: Permission Permission_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Permission"
    ADD CONSTRAINT "Permission_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: Permission Permission_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Permission"
    ADD CONSTRAINT "Permission_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: PriceMovement PriceMovement_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PriceMovement"
    ADD CONSTRAINT "PriceMovement_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: PriceMovement PriceMovement_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PriceMovement"
    ADD CONSTRAINT "PriceMovement_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: PriceMovement PriceMovement_productId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PriceMovement"
    ADD CONSTRAINT "PriceMovement_productId_fkey" FOREIGN KEY ("productId") REFERENCES public."Product"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: ProductAccessory ProductAccessory_accessoryId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProductAccessory"
    ADD CONSTRAINT "ProductAccessory_accessoryId_fkey" FOREIGN KEY ("accessoryId") REFERENCES public."Accessory"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: ProductAccessory ProductAccessory_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProductAccessory"
    ADD CONSTRAINT "ProductAccessory_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: ProductAccessory ProductAccessory_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProductAccessory"
    ADD CONSTRAINT "ProductAccessory_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: ProductAccessory ProductAccessory_productId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ProductAccessory"
    ADD CONSTRAINT "ProductAccessory_productId_fkey" FOREIGN KEY ("productId") REFERENCES public."Product"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: Product Product_categoryId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Product"
    ADD CONSTRAINT "Product_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES public."Category"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: Product Product_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Product"
    ADD CONSTRAINT "Product_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: Product Product_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Product"
    ADD CONSTRAINT "Product_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: PurchaseOrderItem PurchaseOrderItem_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PurchaseOrderItem"
    ADD CONSTRAINT "PurchaseOrderItem_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: PurchaseOrderItem PurchaseOrderItem_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PurchaseOrderItem"
    ADD CONSTRAINT "PurchaseOrderItem_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: PurchaseOrderItem PurchaseOrderItem_productId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PurchaseOrderItem"
    ADD CONSTRAINT "PurchaseOrderItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES public."Product"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: PurchaseOrderItem PurchaseOrderItem_purchaseOrderId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PurchaseOrderItem"
    ADD CONSTRAINT "PurchaseOrderItem_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES public."PurchaseOrder"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: PurchaseOrder PurchaseOrder_branchId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PurchaseOrder"
    ADD CONSTRAINT "PurchaseOrder_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES public."Branch"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: PurchaseOrder PurchaseOrder_cancelledBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PurchaseOrder"
    ADD CONSTRAINT "PurchaseOrder_cancelledBy_fkey" FOREIGN KEY ("cancelledBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: PurchaseOrder PurchaseOrder_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PurchaseOrder"
    ADD CONSTRAINT "PurchaseOrder_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: PurchaseOrder PurchaseOrder_internalRequisitionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PurchaseOrder"
    ADD CONSTRAINT "PurchaseOrder_internalRequisitionId_fkey" FOREIGN KEY ("internalRequisitionId") REFERENCES public."InternalRequisition"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: PurchaseOrder PurchaseOrder_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PurchaseOrder"
    ADD CONSTRAINT "PurchaseOrder_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: PurchaseOrder PurchaseOrder_supplierId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PurchaseOrder"
    ADD CONSTRAINT "PurchaseOrder_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES public."Supplier"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: QuotationItem QuotationItem_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."QuotationItem"
    ADD CONSTRAINT "QuotationItem_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: QuotationItem QuotationItem_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."QuotationItem"
    ADD CONSTRAINT "QuotationItem_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: QuotationItem QuotationItem_productId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."QuotationItem"
    ADD CONSTRAINT "QuotationItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES public."Product"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: QuotationItem QuotationItem_quotationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."QuotationItem"
    ADD CONSTRAINT "QuotationItem_quotationId_fkey" FOREIGN KEY ("quotationId") REFERENCES public."Quotation"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: Quotation Quotation_branchId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Quotation"
    ADD CONSTRAINT "Quotation_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES public."Branch"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: Quotation Quotation_confirmedById_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Quotation"
    ADD CONSTRAINT "Quotation_confirmedById_fkey" FOREIGN KEY ("confirmedById") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: Quotation Quotation_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Quotation"
    ADD CONSTRAINT "Quotation_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: Quotation Quotation_customerId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Quotation"
    ADD CONSTRAINT "Quotation_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES public."Customer"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: Quotation Quotation_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Quotation"
    ADD CONSTRAINT "Quotation_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: Quotation Quotation_salesManagerId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Quotation"
    ADD CONSTRAINT "Quotation_salesManagerId_fkey" FOREIGN KEY ("salesManagerId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: Quotation Quotation_salesOrderId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Quotation"
    ADD CONSTRAINT "Quotation_salesOrderId_fkey" FOREIGN KEY ("salesOrderId") REFERENCES public."SalesOrder"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: RepairJobEvent RepairJobEvent_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RepairJobEvent"
    ADD CONSTRAINT "RepairJobEvent_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: RepairJobEvent RepairJobEvent_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RepairJobEvent"
    ADD CONSTRAINT "RepairJobEvent_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: RepairJobEvent RepairJobEvent_repairId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RepairJobEvent"
    ADD CONSTRAINT "RepairJobEvent_repairId_fkey" FOREIGN KEY ("repairId") REFERENCES public."Repair"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: RepairJobEvent RepairJobEvent_repairReceivedNoteId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RepairJobEvent"
    ADD CONSTRAINT "RepairJobEvent_repairReceivedNoteId_fkey" FOREIGN KEY ("repairReceivedNoteId") REFERENCES public."RepairReceivedNote"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: RepairPart RepairPart_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RepairPart"
    ADD CONSTRAINT "RepairPart_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: RepairPart RepairPart_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RepairPart"
    ADD CONSTRAINT "RepairPart_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: RepairPart RepairPart_productId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RepairPart"
    ADD CONSTRAINT "RepairPart_productId_fkey" FOREIGN KEY ("productId") REFERENCES public."Product"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: RepairPart RepairPart_repairId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RepairPart"
    ADD CONSTRAINT "RepairPart_repairId_fkey" FOREIGN KEY ("repairId") REFERENCES public."Repair"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: RepairPart RepairPart_warehouseId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RepairPart"
    ADD CONSTRAINT "RepairPart_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES public."Warehouse"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: RepairReceivedNoteItem RepairReceivedNoteItem_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RepairReceivedNoteItem"
    ADD CONSTRAINT "RepairReceivedNoteItem_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: RepairReceivedNoteItem RepairReceivedNoteItem_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RepairReceivedNoteItem"
    ADD CONSTRAINT "RepairReceivedNoteItem_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: RepairReceivedNoteItem RepairReceivedNoteItem_productId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RepairReceivedNoteItem"
    ADD CONSTRAINT "RepairReceivedNoteItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES public."Product"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: RepairReceivedNoteItem RepairReceivedNoteItem_repairReceivedNoteId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RepairReceivedNoteItem"
    ADD CONSTRAINT "RepairReceivedNoteItem_repairReceivedNoteId_fkey" FOREIGN KEY ("repairReceivedNoteId") REFERENCES public."RepairReceivedNote"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: RepairReceivedNoteItem RepairReceivedNoteItem_serialItemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RepairReceivedNoteItem"
    ADD CONSTRAINT "RepairReceivedNoteItem_serialItemId_fkey" FOREIGN KEY ("serialItemId") REFERENCES public."SerialItem"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: RepairReceivedNote RepairReceivedNote_branchId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RepairReceivedNote"
    ADD CONSTRAINT "RepairReceivedNote_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES public."Branch"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: RepairReceivedNote RepairReceivedNote_cancelledBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RepairReceivedNote"
    ADD CONSTRAINT "RepairReceivedNote_cancelledBy_fkey" FOREIGN KEY ("cancelledBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: RepairReceivedNote RepairReceivedNote_confirmedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RepairReceivedNote"
    ADD CONSTRAINT "RepairReceivedNote_confirmedBy_fkey" FOREIGN KEY ("confirmedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: RepairReceivedNote RepairReceivedNote_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RepairReceivedNote"
    ADD CONSTRAINT "RepairReceivedNote_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: RepairReceivedNote RepairReceivedNote_customerId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RepairReceivedNote"
    ADD CONSTRAINT "RepairReceivedNote_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES public."Customer"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: RepairReceivedNote RepairReceivedNote_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RepairReceivedNote"
    ADD CONSTRAINT "RepairReceivedNote_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: RepairReceivedNote RepairReceivedNote_oldInvoiceId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RepairReceivedNote"
    ADD CONSTRAINT "RepairReceivedNote_oldInvoiceId_fkey" FOREIGN KEY ("oldInvoiceId") REFERENCES public."Invoice"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: RepairReceivedNote RepairReceivedNote_receivedById_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RepairReceivedNote"
    ADD CONSTRAINT "RepairReceivedNote_receivedById_fkey" FOREIGN KEY ("receivedById") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: RepairSerialItem RepairSerialItem_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RepairSerialItem"
    ADD CONSTRAINT "RepairSerialItem_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: RepairSerialItem RepairSerialItem_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RepairSerialItem"
    ADD CONSTRAINT "RepairSerialItem_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: RepairSerialItem RepairSerialItem_productId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RepairSerialItem"
    ADD CONSTRAINT "RepairSerialItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES public."Product"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: RepairSerialItem RepairSerialItem_repairId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RepairSerialItem"
    ADD CONSTRAINT "RepairSerialItem_repairId_fkey" FOREIGN KEY ("repairId") REFERENCES public."Repair"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: RepairSerialItem RepairSerialItem_serialItemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RepairSerialItem"
    ADD CONSTRAINT "RepairSerialItem_serialItemId_fkey" FOREIGN KEY ("serialItemId") REFERENCES public."SerialItem"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: Repair Repair_branchId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Repair"
    ADD CONSTRAINT "Repair_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES public."Branch"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: Repair Repair_completedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Repair"
    ADD CONSTRAINT "Repair_completedBy_fkey" FOREIGN KEY ("completedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: Repair Repair_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Repair"
    ADD CONSTRAINT "Repair_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: Repair Repair_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Repair"
    ADD CONSTRAINT "Repair_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: Repair Repair_repairReceivedNoteId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Repair"
    ADD CONSTRAINT "Repair_repairReceivedNoteId_fkey" FOREIGN KEY ("repairReceivedNoteId") REFERENCES public."RepairReceivedNote"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: Repair Repair_technicianId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Repair"
    ADD CONSTRAINT "Repair_technicianId_fkey" FOREIGN KEY ("technicianId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: RolePermission RolePermission_permissionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RolePermission"
    ADD CONSTRAINT "RolePermission_permissionId_fkey" FOREIGN KEY ("permissionId") REFERENCES public."Permission"(id) ON UPDATE CASCADE ON DELETE CASCADE;

--
-- Name: RolePermission RolePermission_roleId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."RolePermission"
    ADD CONSTRAINT "RolePermission_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES public."Role"(id) ON UPDATE CASCADE ON DELETE CASCADE;

--
-- Name: Role Role_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Role"
    ADD CONSTRAINT "Role_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: Role Role_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Role"
    ADD CONSTRAINT "Role_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: Role Role_parentRoleId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Role"
    ADD CONSTRAINT "Role_parentRoleId_fkey" FOREIGN KEY ("parentRoleId") REFERENCES public."Role"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: SalesOrder SalesOrder_branchId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SalesOrder"
    ADD CONSTRAINT "SalesOrder_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES public."Branch"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: SalesOrder SalesOrder_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SalesOrder"
    ADD CONSTRAINT "SalesOrder_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: SalesOrder SalesOrder_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SalesOrder"
    ADD CONSTRAINT "SalesOrder_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: SerialItemAccessory SerialItemAccessory_accessoryId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SerialItemAccessory"
    ADD CONSTRAINT "SerialItemAccessory_accessoryId_fkey" FOREIGN KEY ("accessoryId") REFERENCES public."Accessory"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: SerialItemAccessory SerialItemAccessory_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SerialItemAccessory"
    ADD CONSTRAINT "SerialItemAccessory_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: SerialItemAccessory SerialItemAccessory_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SerialItemAccessory"
    ADD CONSTRAINT "SerialItemAccessory_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: SerialItemAccessory SerialItemAccessory_serialItemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SerialItemAccessory"
    ADD CONSTRAINT "SerialItemAccessory_serialItemId_fkey" FOREIGN KEY ("serialItemId") REFERENCES public."SerialItem"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: SerialItemMovement SerialItemMovement_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SerialItemMovement"
    ADD CONSTRAINT "SerialItemMovement_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: SerialItemMovement SerialItemMovement_goodsReceivedNoteDeliveryId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SerialItemMovement"
    ADD CONSTRAINT "SerialItemMovement_goodsReceivedNoteDeliveryId_fkey" FOREIGN KEY ("goodsReceivedNoteDeliveryId") REFERENCES public."GoodsReceivedNoteDelivery"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: SerialItemMovement SerialItemMovement_invoiceId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SerialItemMovement"
    ADD CONSTRAINT "SerialItemMovement_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES public."Invoice"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: SerialItemMovement SerialItemMovement_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SerialItemMovement"
    ADD CONSTRAINT "SerialItemMovement_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: SerialItemMovement SerialItemMovement_serialItemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SerialItemMovement"
    ADD CONSTRAINT "SerialItemMovement_serialItemId_fkey" FOREIGN KEY ("serialItemId") REFERENCES public."SerialItem"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: SerialItemMovement SerialItemMovement_stockTransferId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SerialItemMovement"
    ADD CONSTRAINT "SerialItemMovement_stockTransferId_fkey" FOREIGN KEY ("stockTransferId") REFERENCES public."StockTransfer"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: SerialItem SerialItem_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SerialItem"
    ADD CONSTRAINT "SerialItem_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: SerialItem SerialItem_goodsReceivedNoteDeliveryId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SerialItem"
    ADD CONSTRAINT "SerialItem_goodsReceivedNoteDeliveryId_fkey" FOREIGN KEY ("goodsReceivedNoteDeliveryId") REFERENCES public."GoodsReceivedNoteDelivery"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: SerialItem SerialItem_invoiceId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SerialItem"
    ADD CONSTRAINT "SerialItem_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES public."Invoice"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: SerialItem SerialItem_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SerialItem"
    ADD CONSTRAINT "SerialItem_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: SerialItem SerialItem_productId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SerialItem"
    ADD CONSTRAINT "SerialItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES public."Product"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: SerialItem SerialItem_warehouseId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."SerialItem"
    ADD CONSTRAINT "SerialItem_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES public."Warehouse"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: Session Session_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Session"
    ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE CASCADE;

--
-- Name: Setting Setting_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Setting"
    ADD CONSTRAINT "Setting_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: Setting Setting_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Setting"
    ADD CONSTRAINT "Setting_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: StockLevel StockLevel_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockLevel"
    ADD CONSTRAINT "StockLevel_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: StockLevel StockLevel_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockLevel"
    ADD CONSTRAINT "StockLevel_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: StockLevel StockLevel_productId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockLevel"
    ADD CONSTRAINT "StockLevel_productId_fkey" FOREIGN KEY ("productId") REFERENCES public."Product"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: StockLevel StockLevel_warehouseId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockLevel"
    ADD CONSTRAINT "StockLevel_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES public."Warehouse"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: StockMovement StockMovement_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockMovement"
    ADD CONSTRAINT "StockMovement_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: StockMovement StockMovement_goodsReceivedNoteId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockMovement"
    ADD CONSTRAINT "StockMovement_goodsReceivedNoteId_fkey" FOREIGN KEY ("goodsReceivedNoteId") REFERENCES public."GoodsReceivedNote"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: StockMovement StockMovement_invoiceId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockMovement"
    ADD CONSTRAINT "StockMovement_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES public."Invoice"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: StockMovement StockMovement_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockMovement"
    ADD CONSTRAINT "StockMovement_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: StockMovement StockMovement_productId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockMovement"
    ADD CONSTRAINT "StockMovement_productId_fkey" FOREIGN KEY ("productId") REFERENCES public."Product"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: StockMovement StockMovement_stockTransferId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockMovement"
    ADD CONSTRAINT "StockMovement_stockTransferId_fkey" FOREIGN KEY ("stockTransferId") REFERENCES public."StockTransfer"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: StockMovement StockMovement_warehouseId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockMovement"
    ADD CONSTRAINT "StockMovement_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES public."Warehouse"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: StockTransferItem StockTransferItem_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransferItem"
    ADD CONSTRAINT "StockTransferItem_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: StockTransferItem StockTransferItem_invoiceId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransferItem"
    ADD CONSTRAINT "StockTransferItem_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES public."Invoice"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: StockTransferItem StockTransferItem_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransferItem"
    ADD CONSTRAINT "StockTransferItem_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: StockTransferItem StockTransferItem_productId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransferItem"
    ADD CONSTRAINT "StockTransferItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES public."Product"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: StockTransferItem StockTransferItem_stockTransferId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransferItem"
    ADD CONSTRAINT "StockTransferItem_stockTransferId_fkey" FOREIGN KEY ("stockTransferId") REFERENCES public."StockTransfer"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: StockTransferReceiptItem StockTransferReceiptItem_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransferReceiptItem"
    ADD CONSTRAINT "StockTransferReceiptItem_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: StockTransferReceiptItem StockTransferReceiptItem_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransferReceiptItem"
    ADD CONSTRAINT "StockTransferReceiptItem_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: StockTransferReceiptItem StockTransferReceiptItem_receiptId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransferReceiptItem"
    ADD CONSTRAINT "StockTransferReceiptItem_receiptId_fkey" FOREIGN KEY ("receiptId") REFERENCES public."StockTransferReceipt"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: StockTransferReceiptItem StockTransferReceiptItem_stockTransferItemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransferReceiptItem"
    ADD CONSTRAINT "StockTransferReceiptItem_stockTransferItemId_fkey" FOREIGN KEY ("stockTransferItemId") REFERENCES public."StockTransferItem"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: StockTransferReceipt StockTransferReceipt_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransferReceipt"
    ADD CONSTRAINT "StockTransferReceipt_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: StockTransferReceipt StockTransferReceipt_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransferReceipt"
    ADD CONSTRAINT "StockTransferReceipt_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: StockTransferReceipt StockTransferReceipt_stockTransferId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransferReceipt"
    ADD CONSTRAINT "StockTransferReceipt_stockTransferId_fkey" FOREIGN KEY ("stockTransferId") REFERENCES public."StockTransfer"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: StockTransferSerialItem StockTransferSerialItem_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransferSerialItem"
    ADD CONSTRAINT "StockTransferSerialItem_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: StockTransferSerialItem StockTransferSerialItem_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransferSerialItem"
    ADD CONSTRAINT "StockTransferSerialItem_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: StockTransferSerialItem StockTransferSerialItem_receiptId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransferSerialItem"
    ADD CONSTRAINT "StockTransferSerialItem_receiptId_fkey" FOREIGN KEY ("receiptId") REFERENCES public."StockTransferReceipt"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: StockTransferSerialItem StockTransferSerialItem_serialItemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransferSerialItem"
    ADD CONSTRAINT "StockTransferSerialItem_serialItemId_fkey" FOREIGN KEY ("serialItemId") REFERENCES public."SerialItem"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: StockTransferSerialItem StockTransferSerialItem_shipmentId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransferSerialItem"
    ADD CONSTRAINT "StockTransferSerialItem_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES public."StockTransferShipment"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: StockTransferSerialItem StockTransferSerialItem_stockTransferItemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransferSerialItem"
    ADD CONSTRAINT "StockTransferSerialItem_stockTransferItemId_fkey" FOREIGN KEY ("stockTransferItemId") REFERENCES public."StockTransferItem"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: StockTransferShipmentItem StockTransferShipmentItem_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransferShipmentItem"
    ADD CONSTRAINT "StockTransferShipmentItem_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: StockTransferShipmentItem StockTransferShipmentItem_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransferShipmentItem"
    ADD CONSTRAINT "StockTransferShipmentItem_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: StockTransferShipmentItem StockTransferShipmentItem_shipmentId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransferShipmentItem"
    ADD CONSTRAINT "StockTransferShipmentItem_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES public."StockTransferShipment"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: StockTransferShipmentItem StockTransferShipmentItem_stockTransferItemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransferShipmentItem"
    ADD CONSTRAINT "StockTransferShipmentItem_stockTransferItemId_fkey" FOREIGN KEY ("stockTransferItemId") REFERENCES public."StockTransferItem"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: StockTransferShipment StockTransferShipment_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransferShipment"
    ADD CONSTRAINT "StockTransferShipment_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: StockTransferShipment StockTransferShipment_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransferShipment"
    ADD CONSTRAINT "StockTransferShipment_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: StockTransferShipment StockTransferShipment_stockTransferId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransferShipment"
    ADD CONSTRAINT "StockTransferShipment_stockTransferId_fkey" FOREIGN KEY ("stockTransferId") REFERENCES public."StockTransfer"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: StockTransfer StockTransfer_branchId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransfer"
    ADD CONSTRAINT "StockTransfer_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES public."Branch"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: StockTransfer StockTransfer_cancelledBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransfer"
    ADD CONSTRAINT "StockTransfer_cancelledBy_fkey" FOREIGN KEY ("cancelledBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: StockTransfer StockTransfer_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransfer"
    ADD CONSTRAINT "StockTransfer_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: StockTransfer StockTransfer_fromWarehouseId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransfer"
    ADD CONSTRAINT "StockTransfer_fromWarehouseId_fkey" FOREIGN KEY ("fromWarehouseId") REFERENCES public."Warehouse"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: StockTransfer StockTransfer_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransfer"
    ADD CONSTRAINT "StockTransfer_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: StockTransfer StockTransfer_toWarehouseId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."StockTransfer"
    ADD CONSTRAINT "StockTransfer_toWarehouseId_fkey" FOREIGN KEY ("toWarehouseId") REFERENCES public."Warehouse"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: Supplier Supplier_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Supplier"
    ADD CONSTRAINT "Supplier_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: Supplier Supplier_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Supplier"
    ADD CONSTRAINT "Supplier_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: TroubleshootEvent TroubleshootEvent_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TroubleshootEvent"
    ADD CONSTRAINT "TroubleshootEvent_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: TroubleshootEvent TroubleshootEvent_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TroubleshootEvent"
    ADD CONSTRAINT "TroubleshootEvent_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: TroubleshootEvent TroubleshootEvent_troubleshootId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TroubleshootEvent"
    ADD CONSTRAINT "TroubleshootEvent_troubleshootId_fkey" FOREIGN KEY ("troubleshootId") REFERENCES public."Troubleshoot"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: Troubleshoot Troubleshoot_branchId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Troubleshoot"
    ADD CONSTRAINT "Troubleshoot_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES public."Branch"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: Troubleshoot Troubleshoot_cancelledBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Troubleshoot"
    ADD CONSTRAINT "Troubleshoot_cancelledBy_fkey" FOREIGN KEY ("cancelledBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: Troubleshoot Troubleshoot_confirmedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Troubleshoot"
    ADD CONSTRAINT "Troubleshoot_confirmedBy_fkey" FOREIGN KEY ("confirmedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: Troubleshoot Troubleshoot_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Troubleshoot"
    ADD CONSTRAINT "Troubleshoot_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: Troubleshoot Troubleshoot_customerId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Troubleshoot"
    ADD CONSTRAINT "Troubleshoot_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES public."Customer"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: Troubleshoot Troubleshoot_emailSentBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Troubleshoot"
    ADD CONSTRAINT "Troubleshoot_emailSentBy_fkey" FOREIGN KEY ("emailSentBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: Troubleshoot Troubleshoot_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Troubleshoot"
    ADD CONSTRAINT "Troubleshoot_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: Troubleshoot Troubleshoot_oldInvoiceId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Troubleshoot"
    ADD CONSTRAINT "Troubleshoot_oldInvoiceId_fkey" FOREIGN KEY ("oldInvoiceId") REFERENCES public."Invoice"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: Troubleshoot Troubleshoot_productId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Troubleshoot"
    ADD CONSTRAINT "Troubleshoot_productId_fkey" FOREIGN KEY ("productId") REFERENCES public."Product"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: Troubleshoot Troubleshoot_serialItemId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Troubleshoot"
    ADD CONSTRAINT "Troubleshoot_serialItemId_fkey" FOREIGN KEY ("serialItemId") REFERENCES public."SerialItem"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: UserDropdownRole UserDropdownRole_dropdownId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."UserDropdownRole"
    ADD CONSTRAINT "UserDropdownRole_dropdownId_fkey" FOREIGN KEY ("dropdownId") REFERENCES public."UserDropdown"(id) ON UPDATE CASCADE ON DELETE CASCADE;

--
-- Name: UserDropdownRole UserDropdownRole_roleId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."UserDropdownRole"
    ADD CONSTRAINT "UserDropdownRole_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES public."Role"(id) ON UPDATE CASCADE ON DELETE CASCADE;

--
-- Name: UserDropdownUser UserDropdownUser_dropdownId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."UserDropdownUser"
    ADD CONSTRAINT "UserDropdownUser_dropdownId_fkey" FOREIGN KEY ("dropdownId") REFERENCES public."UserDropdown"(id) ON UPDATE CASCADE ON DELETE CASCADE;

--
-- Name: UserDropdownUser UserDropdownUser_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."UserDropdownUser"
    ADD CONSTRAINT "UserDropdownUser_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE CASCADE;

--
-- Name: UserDropdown UserDropdown_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."UserDropdown"
    ADD CONSTRAINT "UserDropdown_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: UserDropdown UserDropdown_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."UserDropdown"
    ADD CONSTRAINT "UserDropdown_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: User User_branchId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."User"
    ADD CONSTRAINT "User_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES public."Branch"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: User User_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."User"
    ADD CONSTRAINT "User_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE;

--
-- Name: User User_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."User"
    ADD CONSTRAINT "User_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE;

--
-- Name: User User_roleId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."User"
    ADD CONSTRAINT "User_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES public."Role"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

--
-- Name: Warehouse Warehouse_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Warehouse"
    ADD CONSTRAINT "Warehouse_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- Name: Warehouse Warehouse_modifiedBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Warehouse"
    ADD CONSTRAINT "Warehouse_modifiedBy_fkey" FOREIGN KEY ("modifiedBy") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

--
-- PostgreSQL database dump complete
--

-- Starting rows the app needs (permissions and company settings are made by the server at start-up; the first user by
-- `npm run db:seed`).
INSERT INTO public."Branch" ("code", "name") VALUES ('01', 'Main Branch');
INSERT INTO public."Warehouse" ("name") VALUES ('Main'), ('Replacement');
