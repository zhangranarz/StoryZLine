# Demo kit

Try StoryZLine without a real Bitbucket: a pretend Bitbucket serves the sample Route, Endpoint, API, Controller and Command files in this folder.

## Start

1. In one window: `python tools/mock_bitbucket.py` (or your own `python.exe` with the full path). It listens on http://127.0.0.1:5199.
2. In another: start StoryZLine as usual (`start.cmd`, or `python server.py --open`).
3. **⚙ Settings**: click **Load** and choose `samples/demo-list.csv`, or type URL `http://127.0.0.1:5199`. Use any user ID and any password (the password `wrong` shows a failed login). Click **Log in**.

## Try a repository with a base

In **Repository**, pick `spl-payments`, type `spl-core` in **Base repository** and click **Pull from Bitbucket**. Routes lists two routes plus two from `spl-core`; `spl.validate` is in both, so the one of `spl-core` is *overridden*. In **eComm**, type `/spl/payments/submit` and click **Pull from Bitbucket**: 8 files are pulled, among them `core-routes.xml`, `core-beans.xml`, `SubmitApi` and `SubmitPaymentCommand` from `spl-core`. `limitCheck` is defined in `spl-core`, but its class `LimitProcessor` is in both: the one of `spl-payments` is shown.

Its routes also use templates: `payNotice.vm` is in both repositories (that of `spl-payments` is used), `splFooter.vm` only in `spl-core`, and `gone.vm` nowhere, so it is reported as not found.

## Try the Repository tab

In **Repository**, pick Repository `banking-api` and click **Pull from Bitbucket**: its 51 files are shown as a folder tree (`src/main/java/com/...` and `src/main/resources/routes/...`), and **Endpoints** lists 11 mappings of the files in `com/endpoint/` and `com/rest/`: `AccountEndpoint` (Spring), `TransferEndpoint` (JAX-RS), `CardEndpoint` (paths in constants, partly in `com/common/ApiPaths`) and `StatementResource` (mappings on the interface `com/contract/StatementContract`); `EndpointHeaders` has none. Click **Trace** on a row to fill in the eComm tab with it; change the folder to `api` to map `PaymentEndpoint`. **Components › Processor** lists the ten classes under `processor/` and its subfolders `fraud/`, `v1/`, `v2/` and `v3/` (the one in `src/test` is left out): `v3/NotifyProcessor` has its name in the constant `BeanNames.NOTIFY_CUSTOMER`, `v3/KYCCheck` is a `@Service`, and both are Processors through `BaseProcessor`; `v1/SubmitProcessor` is `@Component("submitProcessor")`, `v2/SubmitProcessor` has no `@Component` (**N/A**); `FraudScoreProcessor` is `@Component("fraudScore")`, `AmlCheckProcessor` a bare `@Component` (default name `amlCheckProcessor`), `FraudRules` neither a component nor a Processor. **Components › Util** lists the three classes under `util/` the same way: `maskAccount` is a component, `v2/RoundAmountProcessor` a Processor without a name (**N/A**), `MoneyUtils` neither. Above it, **+ remittance (3)** offers the folder `com/base/remittance`, which no list covers: click it and its two processors and `RemittanceDateUtil` are added; **+ common (1)** is there for `com/common/AmountUtil`. **Routes** (folders `routes, resources`) lists the 15 routes of the 14 XML files: the nine files under `routes/` (including `routes/balance/`, `routes/base/` and `routes/common/`), `health.check` from `resources/camel-context.xml`, and four with no route, `logback.xml`, `spring/refund-beans.xml`, `spring/variant-beans.xml` and `ops/src/main/resources/ops-beans.xml`, counted in the note; the test routes in `src/test` are left out. **Components › Bean** lists the 11 beans in those files (in `variant-beans.xml`: `vipRefundCheck` has its class from its parent in `refund-beans.xml`, `goldRefundCheck` is its alias, and `submitGateway` has another class in the profiles `v1` and `v2`): four classes link to their Java files under `src/main/java/com/base/…`; `opsFraudScore` (defined in the `ops` module, whose `src/main/java` does not have the class) links to `FraudScoreProcessor.java` in the main module, tagged *other module*; `traceFormatter` (`com.shared.trace.TraceFormatter`, a library class) and `healthProbe` show *not in the repository*. That Endpoints list is now the Endpoint index: in the eComm tab, type API `/spl-banking/accounts/123/balance` and click **Find Endpoint** (or clear the Endpoint File and click Pull): the Endpoint box is filled in with `AccountEndpoint`, and the Route box with the three releases of its route in `routes/balance/`. After **Pull from Bitbucket**, Route › Flow has a tab for each, newest first: `R1.10_getBalance` (marked **★ Latest 1.10**), `R1.9_getBalance`, `R1.2_getBalance`. With the folder `api` mapped instead, `/spl-banking/payments/submit` fills the Endpoint box with `PaymentEndpoint` and the Route box with four Endpoint Files, the files that have a route from `…_processSubmitApi` (`payment-routes`, `payment-spl-1.1`, `payment-v-1.1` and `refund-routes`); `/payments/cancel/9` gives two. The submit routes call `spl.audit` → `seda:audit.write` → `base.mask` → `common.trace`, and the refund route uses `bean:refundLimitCheck`, defined in `resources/spring/refund-beans.xml`, so the Reference Files become `routes/base/base-routes.xml`, `routes/common/common-routes.xml` and `spring/refund-beans.xml`; the cancel routes call no other file, so the Reference Files are cleared. The same happens on **Pull from Bitbucket** with a Route box you filled in yourself (e.g. Endpoint File `payment*` and no Reference File): `base-routes` and `common-routes` are added as Reference Files and pulled. **Template** lists `templates/submitApplication.vm` and `templates/submitReceipt.ftl`, used by the route `payments.v1.submit`, and `templates/mail/paymentReceipt.vm`, used by none; their service versions are 2.3, 1.4 (the default) and none. Type `processor` in the filter to see only the two Processor classes; put `src/main/resources` in Path to scan just that folder.

## Try it in the eComm tab

Fill in the four boxes (Project `DEMO`, Repository `ecomm-services`):

| Box | Path | File(s) |
|---|---|---|
| Endpoint | `src/main/java/com/example/ecomm/enq` | File `CustomerPortfolioEndpoint` |
| Route | `src/main/resources/routes` | Endpoint File `portfolio-routes` (Extension `.xml`); Reference File empty |
| APIController | `src/main/java/com/example/ecomm/enq/controller` | API File `CustomerPortfolioApi`, Controller File `CustomerPortfolioController` |
| Command | `src/main/java/com/example/ecomm/enq/command` | File `CustomerPortfolioCommand` |

Then type an **API** and click **Pull from Bitbucket**:

| API | Flow rows: Endpoint → API → Controller (→ Command) |
|---|---|
| `/spl-banking/enq/customer/portfolio/12345` | `getPortfolio()` → `getPortfolio()` → `getPortfolio()` → `enquire()`; and `updatePortfolio()` (POST) → `validate()`, `savePortfolio()` → `validate()`, `savePortfolio()` → `update()` |
| `/enq/customer/overview` | `summary()` → `summary()` → `summary()`, exact match |
| `/enq/customer/portfolio/12345/export` | `exportPortfolio()` → `exportCsv()` → `exportCsv()` (the names differ along the way) |
| `/enq/customer/unknown` | none: the whole Endpoint file is shown |
| *(empty)* | every mapping in the Endpoint |

The diagram (**Process › Diagram**, the first tab of the results) draws both rows: Request → Endpoint → route → API → Controller → Command. Click a row in Flow, or a box, to highlight one path.

`portfolio-routes.xml` is a Camel-style route file: each `<route>` starts `from` `direct:ecomm.portfolio_<Endpoint method>`. So the GET row's route is `ecomm.portfolio.get` (`_getPortfolio`) and the POST row's `ecomm.portfolio.update` (`_updatePortfolio`); the Route pane shows only the selected row's `<route>` section. `_getPortfolioHistory` and a commented-out route are deliberately not matched. (`gateway-routes.xml` is an older path-pattern style file, used when no route matches by name.)

How the demo is wired: the Endpoint holds a `CustomerPortfolioApi portfolioApi` field and calls it; `CustomerPortfolioController implements CustomerPortfolioApi` and calls `CustomerPortfolioCommand`, whose methods each send one host request (the made-up service codes are in its `SERVICE_` constants). (The Endpoint and Controller also call `PortfolioRequestValidator` and `PortfolioResponseBuilder`; they have no box in the page.) GET is matched to the API and Controller methods by its own name, `getPortfolio` (*(same name)* in the Flow table); the POST's `updatePortfolio` has no method of that name there, so the calls it makes are followed instead and reach two methods; the Endpoint's `audit.log(...)` calls are not counted, because `audit` is neither the API nor the Controller.

Also try:
- Clear the Controller File: the Controller column says *not pulled*, the API column still fills.
- `enterprise-services`, Path `src/main/java/com/example/enterprise`, File `AccountBalanceResource` in the Endpoint box (APIController files cleared), API `/accounts/123-456/balance`: a JAX-RS example.
- File `Missing` gives *File not found* in that pane; the password `wrong` gives *Bitbucket rejected the login*.

## @CommandHandler: the banking-api repository

Here the Command is not typed in: it is found from the Controller. Repository `banking-api` in each box:

| Box | Path | File(s) |
|---|---|---|
| Endpoint | `src/main/java/com/api` | File `PaymentEndpoint` |
| Route | `src/main/resources/routes` | Endpoint File `payment-routes` (Extension `.xml`); Reference File empty |
| APIController | `src/main/java/com/api` | API File `PaymentApi`, Controller File `PaymentController` |
| Command | *(leave empty)* | |

API `/spl-banking/payments/submit`: Endpoint `processSubmitApi()` → route `payments.submit` → API and Controller `processSubmitApi()` *(same name)*. That Controller method has `@CommandHandler(command = "SubmitApiCommand", validator = "SubmitApiValidator")`, so `src/main/java/com/processing/impl/SubmitApiCommand.java` (the Controller's folder without `api`, plus `processing/impl`) is pulled, and the Command box is filled in with it. Try `/spl-banking/payments/cancel/77` too: its `@CommandHandler` is written over three lines and leads to `CancelApiCommand`.

### Several Route files: `payment*`

In the same setup, put `payment*` as the Endpoint File (Extension `.xml`). The routes folder holds `payment-routes.xml`, `payment-spl-1.1.xml`, `payment-v-1.1.xml` and `refund-routes.xml`; the first three are pulled, `refund-routes.xml` is left out. With API `/spl-banking/payments/submit` each file has a route for `processSubmitApi` (`payments.submit`, `payments.spl.submit`, `payments.v1.submit`), so the Route pane shows three tabs with `1` each. With `/spl-banking/payments/cancel/77`, `payment-v-1.1.xml` has no cancel route: its tab shows `0`, and is hidden while **Hide files without a route** is ticked ("1 hidden").

The **Route flow** card for the submit row then shows how `payments.submit` runs: `log`, a call to `direct:payments.validate` (followed: a `doTry` with a `doCatch` for `IllegalArgumentException` that sets HTTP 400 and stops), then a `choice`: when the `channel` header is `SPL` it goes to `direct:payments.spl_processSubmitApi` (followed into `payment-spl-1.1.xml`, which calls `direct:spl.audit` there), otherwise to `bean:paymentController?method=processSubmitApi` (linked to the Controller method). The audit route's `seda:audit.write` has no route in the payment files, and is marked *not found*. Now put `base-routes` as the **Reference File**, with its own Path `src/main/resources/routes/base`: `seda:audit.write` is found in `base-routes.xml` by its `<from uri>`, and the `direct:base.mask` it calls is found by route id (the `base.mask` route starts with another uri); the Reference list shows 5 of 6 found: `base.mask` calls `direct:common.trace`, which is in another folder. Click **+ Reference File** and fill in Path `src/main/resources/routes/common`, File `common-routes`: pull again, and all 6 are found.

`base-routes.xml` also defines three Spring beans (`<beans:bean id class>`). The steps that use them (`<process ref="paymentRequestCheck"/>`, `bean:auditService?method=write`, and `bean:validateSubmitProcessor` in `payment-v-1.1.xml`) get a **→ class** link, and the classes are pulled from `src/main/java/com/base/...` into the **Processor** pane (the class line and `process()` or `write()`). Two steps of `payment-v-1.1.xml` use beans that no XML defines, `bean:fraudScore` and `<process ref="amlCheckProcessor"/>`: they are found as `@Component` classes in the Components index (Repository › Components › Processor) and get a **→ class** link too, tagged *@Component* in the Reference list. With the Reference Files filled in by Find Endpoint, the Reference list shows 14 of 14 found.
