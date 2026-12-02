import React from "react";
import { createRoot } from "react-dom/client";
import { SitePublicationDatePicker } from "../../src/components/pages/SitePublicationDatePicker";

// The experience page's date picker (#965) on a synthetic experience (e2e/date-picker-empty-day.spec.ts): no server, no account.
Object.assign(globalThis, { React });

const offer = {
  id: "synthetic-offer", name: "Synthetic evening", shortDescription: null,
  pricing: { currency: "JPY", taxIncluded: true, adultPriceYen: 5000, child: null },
  capacity: 6, maxPartySize: 6, minimumParticipants: 1, minimumChargeableParticipants: 1,
  durationMinutes: 120, startTime: "18:00", weekdays: [6],
  cancellationPolicy: { code: "CUSTOM", freeCancellationHoursBefore: null },
  cancellationTerms: { cancellationWindowMinutesBeforeStart: 1440, refundBasisPoints: 5000 },
  acceptanceMode: "INSTANT", bookingQuestions: [], bookingQuestionsFingerprint: "0".repeat(64),
};

window.mountDatePicker = (locale, options = {}) => createRoot(document.getElementById("root")!).render(
  <main className="mx-auto grid max-w-6xl gap-10 px-5 py-8 lg:grid-cols-[minmax(0,1fr)_380px]">
    <div><h1 className="text-title">{locale === "ja" ? "合成の夕食" : "Synthetic dinner"}</h1></div>
    <div>
      <SitePublicationDatePicker
        item={{
          publication: { slug: "synthetic-dinner", publicTitle: "Synthetic dinner", sellerDisplayName: "Synthetic seller" },
          saleTerms: { sellerDisplayName: "Synthetic seller", offers: [offer] },
          sellerDisclosure: null,
        } as never}
        locale={locale}
        siteOrigin={window.location.origin}
        bookingHref={locale === "ja" ? "/ja/experiences/synthetic-dinner/book" : "/experiences/synthetic-dinner/book"}
        nextDates={[]}
        inquiryHref={null}
        enabled
        priceFrom={5000}
        ratingLabel={null}
        initial={options.date ? { date: options.date } : null}
      />
    </div>
  </main>,
);
