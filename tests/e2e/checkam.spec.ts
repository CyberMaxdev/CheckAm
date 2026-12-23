import { test, expect } from '@playwright/test';

test.describe('CheckAm consumer and ops flows', () => {
  test('consumer can verify a sample code at 360px without signing up', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('button', { name: /Scan product/i })).toBeVisible();

    // Tap manual entry / sample code
    await page.getByText('770011229944').click();
    await expect(page.getByText(/Recalled/i).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /Report this product/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Scan again/i })).toBeVisible();
  });

  test('consumer can view unknown code result returned with HTTP 404', async ({ page }) => {
    await page.goto('/');
    await page.getByText('000099998888').click();
    await expect(page.getByText(/Unknown/i).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /Report this product/i })).toBeVisible();
  });

  test('consumer can open Nearby Reports and Privacy & Data Deletion views', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /Nearby reports/i }).click();
    await expect(page.getByText(/Nearby community reports/i)).toBeVisible();

    await page.getByRole('button', { name: /Privacy & Data Deletion/i }).click();
    await expect(page.getByText(/Nigeria Data Protection Act/i)).toBeVisible();
  });

  test('manufacturer portal prompts for Google Sign-In before exposing report queue', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /Brand Ops|Ops/i }).first().click();
    await expect(page.getByText(/Brand Operations Portal/i)).toBeVisible();
    await expect(page.getByRole('button', { name: /Sign in with Google/i })).toBeVisible();
  });
});
