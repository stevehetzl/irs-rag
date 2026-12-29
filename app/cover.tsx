/** A publication's small cover, with its number on it. */
export default function Cover({ number }: { number: string }) {
    return (
        // A longer number, such as 590-A, is set smaller to fit
        <span className={number.length > 3 ? 'cover long' : 'cover'}>
            <span className="visually-hidden">Publication </span>
            {number}
        </span>
    );
}
