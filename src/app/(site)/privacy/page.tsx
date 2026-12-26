import type { Metadata } from 'next';
import PageHero from '@/components/sections/PageHero';

export const metadata: Metadata = {
  title: 'Privacy Policy',
  description: 'Privacy policy for Handlyr handyman services in Brooklyn and Queens, NY.',
  alternates: {
    canonical: 'https://handlyr.org/privacy',
  },
};

export default function PrivacyPage() {
  return (
    <>
      <PageHero
        label="Legal"
        title="Privacy Policy"
        description="How we collect and use your information."
      />

      <section className="bg-white py-16 px-4 lg:py-24">
        <div className="max-w-3xl mx-auto prose prose-lg text-text-muted">
          <p className="text-sm text-text-muted mb-8">Last updated: December 26, 2026</p>

          <h2 className="font-heading font-bold text-2xl text-text-dark mt-8 mb-4">1. Information We Collect</h2>
          <p>
            We collect the information you give us when you request a quote, book a job or contact us:
          </p>
          <ul className="list-disc pl-6 space-y-2">
            <li>Your name, phone number, email address and service address</li>
            <li>Details, photos and messages about the job</li>
            <li>Appointment, estimate, invoice and payment records</li>
          </ul>
          <p>
            You may give us this information through our website, by phone, text or email, or through a platform such as Thumbtack, Yelp or Google.
          </p>

          <h2 className="font-heading font-bold text-2xl text-text-dark mt-8 mb-4">2. Information From Thumbtack</h2>
          <p>
            If you contact us on Thumbtack, we receive your request, the contact details Thumbtack shares with us, your messages and any review you leave. We may receive them through Thumbtack&apos;s own app or through software connected to our Thumbtack account. We use this information to answer you, schedule and complete the job, and follow up on it. Thumbtack handles your information under its own privacy policy.
          </p>

          <h2 className="font-heading font-bold text-2xl text-text-dark mt-8 mb-4">3. How We Use Your Information</h2>
          <p>
            We use your information to:
          </p>
          <ul className="list-disc pl-6 space-y-2">
            <li>Respond to your request and prepare an estimate</li>
            <li>Schedule, complete and follow up on a job</li>
            <li>Send invoices and keep business records</li>
            <li>Ask for a review after a job</li>
            <li>Improve our service and measure our advertising</li>
          </ul>
          <p>
            We do not sell or rent your personal information.
          </p>

          <h2 className="font-heading font-bold text-2xl text-text-dark mt-8 mb-4">4. AI-Assisted Replies</h2>
          <p>
            We may use AI tools to help write or send replies to your messages. To do this, the text of your conversation and the job details may be processed by the provider of the AI tool. When we schedule a visit, an AI tool may also use your name, phone number and service address to fill in the booking. If you would rather deal with a person only, tell us in the conversation.
          </p>

          <h2 className="font-heading font-bold text-2xl text-text-dark mt-8 mb-4">5. Who Processes Your Information</h2>
          <p>
            We share information only with services that help us run the business, or when the law requires it:
          </p>
          <ul className="list-disc pl-6 space-y-2">
            <li>Jobber: request forms, scheduling, estimates and invoices</li>
            <li>Thumbtack, Yelp and Google: messages and reviews on those platforms</li>
            <li>AI and messaging software: help with replies and with filling in bookings, including your contact details and service address</li>
            <li>Google Maps Platform: driving time to your address or ZIP code</li>
            <li>Google Analytics and Google Ads: website statistics and advertising measurement</li>
            <li>Hosting, email and payment providers</li>
          </ul>
          <p>
            Each of these services has its own privacy policy.
          </p>

          <h2 className="font-heading font-bold text-2xl text-text-dark mt-8 mb-4">6. Photos</h2>
          <p>
            We use photos of your space or job to prepare an estimate and do the work. They may be stored in the services listed above. We do not publish photos you send us without your permission.
          </p>

          <h2 className="font-heading font-bold text-2xl text-text-dark mt-8 mb-4">7. Analytics and Cookies</h2>
          <p>
            We use Google Analytics and Google Ads to understand how visitors use our website and which ads lead to calls, texts and requests. These services use cookies and similar identifiers. You can block cookies in your browser or use Google&apos;s Analytics opt-out add-on. Some pages also load content from Jobber, Thumbtack and map providers, which receive technical data such as your IP address.
          </p>

          <h2 className="font-heading font-bold text-2xl text-text-dark mt-8 mb-4">8. Storage and Deletion</h2>
          <p>
            We limit access to customer information to the people and services that need it. We keep it only as long as needed for your job, follow-up and business records, or as required by law. Information we receive through Thumbtack&apos;s API is also deleted when Thumbtack&apos;s terms require it.
          </p>

          <h2 className="font-heading font-bold text-2xl text-text-dark mt-8 mb-4">9. Your Choices</h2>
          <p>
            You can ask us for a copy of your information, or ask us to correct or delete it. We may need to keep some records where the law requires it. You can also ask us to stop sending follow-up messages at any time.
          </p>

          <h2 className="font-heading font-bold text-2xl text-text-dark mt-8 mb-4">10. Contact</h2>
          <p>
            For questions about this policy or a request about your information, contact us at:{' '}
            <a href="mailto:order@handlyr.org" className="text-primary-700 underline">
              order@handlyr.org
            </a>
          </p>
        </div>
      </section>
    </>
  );
}
