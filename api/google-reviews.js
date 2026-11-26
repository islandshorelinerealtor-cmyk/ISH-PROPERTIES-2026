export default async function handler(req, res) {
  // TODO: Connect this route to the Google Business Profile API.
  // Keep the API key and OAuth credentials server-side only.
  return res.status(200).json({
    rating: 0,
    totalReviews: 0,
    reviews: []
  });
}
