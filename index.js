const express = require("express");
const ejs = require("ejs");
require('dotenv').config();
const mysql2 = require("mysql2/promise");

const app = express();
const port = 3001;

app.set('view engine', 'ejs');
// app.use(express.static("public"));

app.use(express.urlencoded({
    extended:true
}));

const dbConfig = {
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    host: process.env.DB_HOST,
    port: process.env.DB_PORT,
    database: process.env.DB_NAME,
    dateStrings: true
};

//creating a conection pool
const dbConnection = mysql2.createPool(dbConfig);


app.get("/test", (req, res) => {
    res.send("Test is successful")
})

app.get("/", async function (req, res) {
    const query = `SELECT q.book_id, book_title, GROUP_CONCAT(DISTINCT(author_name)) AS authors, GROUP_CONCAT(DISTINCT(genre_name)) AS genres, avg_ratings, no_of_ratings
                FROM (
                    SELECT books.book_id, book_title, ROUND(AVG(ratings),1) AS avg_ratings, COUNT(review_id) AS no_of_ratings FROM books
                    LEFT JOIN reviews ON books.book_id=reviews.book_id
                    GROUP BY books.book_id, book_title
                ) AS q
                JOIN author_book ON q.book_id = author_book.book_id
                JOIN authors ON author_book.author_id = authors.author_id
                JOIN book_genre ON q.book_id = book_genre.book_id
                JOIN genres ON book_genre.genre_id = genres.genre_id
                GROUP BY q.book_id, book_title, avg_ratings, no_of_ratings`;

    const [books] = await dbConnection.execute(query);
    res.render("library", {
        books
    });

})

app.get("/books/:bookId", async function (req, res) {

    // const searchTerms=req.query.search_terms;
    // const sortBy=req.query.sort_by;
    // const starRating=req.query.star_rating;

    // console.log(searchTerms, sortBy, starRating)

    const bookDetailsQuery = `SELECT books.book_id, book_title, book_description, GROUP_CONCAT(DISTINCT(author_name)) AS authors, GROUP_CONCAT(DISTINCT(genre_name)) AS genres FROM books 
                    JOIN author_book ON books.book_id = author_book.book_id
                    JOIN authors ON author_book.author_id = authors.author_id
                    JOIN book_genre ON books.book_id = book_genre.book_id
                    JOIN genres ON book_genre.genre_id = genres.genre_id
                    WHERE books.book_id = ?`;

    const [rows] = await dbConnection.execute(bookDetailsQuery,[req.params.bookId]);
    const bookDetails = rows[0];

    const bookReviewsQuery = `SELECT review_id, username, ratings, reviews, TIMESTAMPDIFF(HOUR, last_modified, NOW()) AS duration FROM reviews 
                            LEFT JOIN users ON reviews.user_id = users.user_id
                            WHERE book_id =? `;

    let addOn="";
    let bindings = [req.params.bookId];

    if (req.query.search_terms) {
        const searchTerms = req.query.search_terms;
        addOn+='AND reviews.reviews LIKE ? ';
        bindings.push("%" + searchTerms + "%");
    }

    if (parseFloat(req.query.star_rating)>0){
        const starRating = req.query.star_rating;
        if (starRating =="1"){
            addOn += 'AND reviews.ratings >= ? AND reviews.ratings <= ? ';
            bindings.push(parseFloat(starRating)-1,parseFloat(starRating));
        } else {
            addOn +='AND reviews.ratings > ? AND reviews.ratings <= ? ';
            bindings.push (parseFloat(starRating)-1,parseFloat(starRating));
        }
    };
    
    const sortBy = "last_modified";
    const sortOrder = req.query.sort_by ? req.query.sort_by : "DESC"
    addOn+=`ORDER BY ${sortBy} ${sortOrder}`

    updatedQuery= bookReviewsQuery + addOn;
    const [reviews] = await dbConnection.execute(updatedQuery, bindings);

    res.render("book", {
        bookDetails,
        reviews,
    "searchParams":req.query?{...req.query}:''
    });
});

app.get("/books/:bookId/create-review", async function (req, res) {
    const bookId= req.params.bookId;
    const query =`SELECT book_title, GROUP_CONCAT(author_name) AS authors FROM books
                                                    JOIN author_book ON books.book_id = author_book.book_id
                                                    JOIN authors ON author_book.author_id = authors.author_id
                                                    WHERE books.book_id =?`;

    const [rows] = await dbConnection.execute(query, [bookId]);
    const reviewDetails = rows[0];
    
    res.render("create-review-form",{
        reviewDetails
    });
})

app.post("/books/:bookId/create-review", async function (req, res) {
    const connection = await dbConnection.getConnection();

    try{
        await connection.beginTransaction();
        console.log (req.body);

        const sql = `INSERT INTO reviews (book_id, user_id, ratings, reviews, date_created, last_modified) 
                    VALUE (?,?,?,?,NOW(),NOW()) `;
        const bindings = [req.params.bookId, null, req.body.ratings, req.body.review];

        await connection.execute (sql, bindings);
        res.redirect (".");
        
        await connection.commit();
    } catch(e){
        await connection.rollback();
        console.log(e);
    } finally {
        connection.release();
    };

})

// edit reviews
app.get("/books/:bookId/reviews/:reviewId/edit",async function (req,res){
    const query = `SELECT book_title, GROUP_CONCAT(DISTINCT(author_name)) AS authors, ratings, reviews  FROM reviews
                    JOIN books ON reviews.book_id = books.book_id
                    JOIN author_book ON reviews.book_id = author_book.book_id
                    JOIN authors ON author_book.author_id=authors.author_id
                    WHERE review_id=?`;

    const [rows] = await dbConnection.execute(query,[req.params.reviewId]);
    const reviewDetails = rows[0];

    res.render("edit-review-form",{
        reviewDetails
    })
});

app.post("/books/:bookId/reviews/:reviewId/edit", async function(req,res){
    const connection = await dbConnection.getConnection();

    try{
        await connection.beginTransaction();

        const query = `UPDATE reviews SET ratings = ?,
                            reviews = ?,
                            last_modified = NOW()
                            WHERE review_id =?`;
        const bindings=[req.body.ratings, req.body.review, req.params.reviewId];

        await connection.execute(query,bindings);
        res.redirect ("/books/"+ req.params.bookId);

        await connection.commit;
    } catch (e){
        await connection.rollback;
        console.log(e);
    } finally{
        connection.release();
    }
} );

app.get("/books/:bookId/reviews/:reviewId/delete", async function (req,res){
    const query = `SELECT reviews.book_id, book_title, GROUP_CONCAT(DISTINCT(author_name)) AS authors FROM reviews
                    JOIN books ON reviews.book_id = books.book_id
                    JOIN author_book ON reviews.book_id = author_book.book_id
                    JOIN authors ON author_book.author_id=authors.author_id
                    WHERE reviews.review_id=?`

    const [rows] = await dbConnection.execute(query,[req.params.reviewId]);
    const deleteDetails=rows[0];

    res.render("confirm-delete-review",{
        deleteDetails
    })
});

app.post("/books/:bookId/reviews/:reviewId/delete", async function (req, res){
    const connection = await dbConnection.getConnection();
    try{
        await connection.beginTransaction();

        const query = `DELETE FROM reviews WHERE reviews.review_id=?`;
        await connection.execute(query,[req.params.reviewId]);
        
        res.redirect("/books/"+req.params.bookId);

        await connection.commit;
    }catch(e){
        await connection.rollback;
        console.log(e);
    }finally{
        connection.release();
    }
})
app.listen(port, () => { console.log(`Server is running at http://localhost:${port}`) }
)