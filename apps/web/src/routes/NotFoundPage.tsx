import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

export default function NotFoundPage() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Page not found</CardTitle>
        <CardDescription>The page you requested does not exist in this build.</CardDescription>
      </CardHeader>
      <CardContent>
        <Button variant="secondary" asChild>
          <a href="/">Back to status overview</a>
        </Button>
      </CardContent>
    </Card>
  );
}
