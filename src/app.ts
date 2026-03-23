import { getAvailableSlots } from "./services/calendarService";
import { createBooking } from "./services/calendarService";

async function main() {
  const availableSlots = await getAvailableSlots("2023-10-20", 60);
  console.log(availableSlots);

  await createBooking(
    "John Doe",
    "123456789",
    "2023-10-20T10:00:00Z",
    "2023-10-20T11:00:00Z",
  );
}

main();
